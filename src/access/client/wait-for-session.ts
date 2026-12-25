import { loadState } from '../../deploy-guard/runtime/load-state.ts'
import { fatalError } from './fatal-error.ts'
import { currentAccess, isReadFailure, isSignedIn, whenAnswered } from './store.ts'

/* База возвращается за секунды или минуты: перезапуск пулера, смена мастера. */
const RETRY_MS = 5_000
const WINDOW_MS = 120_000
/* Соединение умирает и молча: спрашиваем заново. Каждый следующий срок вдвое длиннее — медленный сервер успеет ответить. */
const SILENT_MS = 30_000

/* После входа и выхода Better Auth перечитывает сессию не сразу, а таймером на 10 мс: до него стор отвечает по-старому и ничем этого не
   выдаёт. Таймер, заведённый позже и на больший срок, сработает после него. */
const SIGNAL_LAG_MS = 20

const unavailable = (): Error => fatalError(503, 'Сервис временно недоступен. Обновите страницу через минуту.')

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

async function readAnswer(required: boolean, deadline: number, silentMs = SILENT_MS): Promise<boolean> {
  const { session } = currentAccess()
  /* На открытой странице ответ «вошёл» уводит с неё, поэтому прежним данным там не верим: после выхода в сторе ещё старый пользователь. */
  const store = await Promise.race([whenAnswered(session, { fresh: !required }), delay(silentMs)])
  if (store === undefined) {
    /* Ответа больше никто не ждёт: `answerInTime`. */
    if (Date.now() >= deadline) return false
    /* Новое чтение отменяет замолчавшее. */
    void session.value.refetch()
    return readAnswer(required, deadline, silentMs * 2)
  }
  /* Перечитать не удалось, но сессия известна: вкладка работает дальше. */
  if (!isReadFailure(store) || (required && isSignedIn(store))) return isSignedIn(store)
  if (!required) return false
  if (Date.now() >= deadline) throw unavailable()
  await delay(RETRY_MS)
  /* За паузу стор мог перечитать сессию и сам: новое чтение отменило бы идущее. */
  if (isReadFailure(session.value)) await session.value.refetch()
  return readAnswer(required, deadline)
}

async function confirmedAnswer(required: boolean): Promise<boolean> {
  const deadline = Date.now() + WINDOW_MS
  const signedIn = await readAnswer(required, deadline)
  if (signedIn === required) return signedIn
  /* Этот ответ уведёт человека со страницы: проверяем, что он не отстал от входа или выхода. */
  await delay(SIGNAL_LAG_MS)
  return readAnswer(required, deadline)
}

/** `undefined` — ответа нет две минуты. */
function answerInTime(required: boolean): Promise<boolean | undefined> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, WINDOW_MS)
    void confirmedAnswer(required)
      .then(resolve, reject)
      .finally(() => {
        clearTimeout(timer)
      })
  })
}

/**
 * Вошёл ли человек — для глобального middleware проекта. `required` — без входа страница не откроется: тогда сбой чтения не «не вошёл», и
 * сессию перечитываем раз в пять секунд. Две минуты без ответа — экран 503, а страница, открытая всем, просто открывается. На сервере —
 * сразу `false`: сессию знает браузер.
 */
export async function waitForSession({ required }: { required: boolean }): Promise<boolean> {
  if (import.meta.server) return false
  /* Сторож загрузки (deploy-guard) не примет ожидание за приложение, которое не поднялось. */
  const load = loadState()
  if (load !== undefined) load.waiting += 1
  try {
    const answer = await answerInTime(required)
    if (answer === undefined && required) throw unavailable()
    return answer ?? false
  } finally {
    if (load !== undefined) load.waiting -= 1
  }
}
