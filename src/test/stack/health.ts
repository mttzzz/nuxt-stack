import { builtId } from './build.ts'

/** The header is set by the tab protection (`stack.deployGuard`): the only build signature that the server process itself carries. */
const BUILD_ID_HEADER = 'x-app-build-id'

/** Path of the `defineReadiness` endpoint: the package knows its response in full. */
export const READINESS_PATH = '/api/health/ready'

/** `absent`: the port is free, `waiting`: the server is still starting, `broken`: won't fix itself, a foreign build or no such endpoint. */
export type Health = { state: 'ready' } | { state: 'absent' | 'waiting' | 'broken'; problem: string }

/* A live port doesn't yet mean "that very build". `lane exec` does not stop processes in the pod:
   an orphaned preview of a past build holds the port and serves HTML linking to chunks
   that are no longer on disk, so the run fails on a hydration timeout as if the code were broken. */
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

/** State of the preview server, from a single request to the readiness probe. */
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

  /* An SPA answers any unknown path with the shell and code 200, so the code alone is not enough. */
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
