import { fatalError } from './fatal-error.ts'
import { currentAccess, isReadFailure, isSignedIn, whenAnswered } from './store.ts'

/* База возвращается за секунды или минуты: перезапуск пулера, смена мастера. */
const RETRY_MS = 5_000
const WINDOW_MS = 120_000

/* После входа и выхода Better Auth перечитывает сессию не сразу, а таймером на 10 мс: до него стор отвечает по-старому и ничем этого не
   выдаёт. Таймер, заведённый позже и на больший срок, сработает после него. */
const SIGNAL_LAG_MS = 20

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

async function readAnswer(required: boolean, deadline: number): Promise<boolean> {
  const { session } = currentAccess()
  /* На открытой странице ответ «вошёл» уводит с неё, поэтому прежним данным там не верим: после выхода в сторе ещё старый пользователь. */
  const store = await whenAnswered(session, { fresh: !required })
  /* Перечитать не удалось, но сессия известна: вкладка работает дальше. */
  if (!isReadFailure(store) || (required && isSignedIn(store))) return isSignedIn(store)
  if (!required) return false
  if (Date.now() >= deadline) {
    throw fatalError(503, 'Сервис временно недоступен. Обновите страницу через минуту.')
  }
  await delay(RETRY_MS)
  /* За паузу стор мог перечитать сессию и сам: новое чтение отменило бы идущее. */
  if (isReadFailure(session.value)) await session.value.refetch()
  return readAnswer(required, deadline)
}

/**
 * Вошёл ли человек — для глобального middleware проекта. `required` — без входа страница не откроется: тогда сбой чтения не «не вошёл», и
 * сессию перечитываем раз в пять секунд до двух минут, а потом показываем экран 503. На сервере — сразу `false`: сессию знает браузер.
 */
export async function waitForSession({ required }: { required: boolean }): Promise<boolean> {
  if (import.meta.server) return false
  const deadline = Date.now() + WINDOW_MS
  const signedIn = await readAnswer(required, deadline)
  if (signedIn === required) return signedIn
  /* Этот ответ уведёт человека со страницы: проверяем, что он не отстал от входа или выхода. */
  await delay(SIGNAL_LAG_MS)
  return readAnswer(required, deadline)
}
