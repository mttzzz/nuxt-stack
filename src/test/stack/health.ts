import { builtId } from './build.ts'

/** Заголовок ставит защита вкладок (`stack.deployGuard`) — единственная подпись сборки, которую несёт сам серверный процесс. */
const BUILD_ID_HEADER = 'x-app-build-id'

/** Путь ручки `defineReadiness`: её ответ пакет знает целиком. */
export const READINESS_PATH = '/api/health/ready'

/** `absent` — порт свободен, `waiting` — сервер ещё поднимается, `broken` — само не пройдёт: чужая сборка или нет такой ручки. */
export type Health = { state: 'ready' } | { state: 'absent' | 'waiting' | 'broken'; problem: string }

/* Живой порт ещё не значит «та самая сборка». `lane exec` не гасит процессы в поде: осиротевший preview прошлой сборки держит порт
   и отдаёт HTML со ссылками на чанки, которых на диске уже нет, — прогон падает по таймауту гидратации, будто сломан код. */
function foreignBuild(root: string, served: string | null): string | undefined {
  const built = builtId(root)
  if (served !== null && served === built) return undefined
  if (served === null) {
    return `нет заголовка ${BUILD_ID_HEADER}: на порту чужой сервер, или в проекте выключен stack.deployGuard`
  }
  return `отвечает чужая сборка: сервер держит ${served}, на диске ${built ?? 'сборки нет'}`
}

function parseObject(text: string): { status?: unknown } | undefined {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null ? value : undefined
  } catch {
    return undefined
  }
}

/** Состояние preview-сервера по одному запросу к пробе готовности. */
export async function checkHealth(root: string, host: string, path: string): Promise<Health> {
  let response: Response
  let body: string
  try {
    response = await fetch(`${host}${path}`, { signal: AbortSignal.timeout(5_000) })
    body = await response.text()
  } catch (error) {
    return error instanceof Error && error.name === 'TimeoutError'
      ? { state: 'waiting', problem: `${host} не ответил на ${path} за 5 секунд` }
      : { state: 'absent', problem: `${host} не отвечает: поднимите стенд — bun run test:server` }
  }

  const foreign = foreignBuild(root, response.headers.get(BUILD_ID_HEADER))
  if (foreign !== undefined) {
    return {
      state: 'broken',
      problem: `${host}: ${foreign}. Погасите его — bun run test:down — и поднимите стенд заново`,
    }
  }

  /* SPA отвечает оболочкой с кодом 200 на любой неизвестный путь, поэтому одного кода мало. */
  const answer = parseObject(body)
  if (response.status === 404 || (response.ok && answer === undefined)) {
    return { state: 'broken', problem: `${path}: такой ручки в проекте нет — ответ ${response.status}, не JSON пробы` }
  }
  if (!response.ok) return { state: 'waiting', problem: `${path}: ${response.status} ${body.slice(0, 200)}` }
  if (path === READINESS_PATH && answer?.status !== 'ready') {
    return { state: 'waiting', problem: `${path}: нет status "ready" в ответе ${body.slice(0, 200)}` }
  }
  return { state: 'ready' }
}
