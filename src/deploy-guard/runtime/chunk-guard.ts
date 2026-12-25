import type { ChunkReloadBlockedEventDetail } from '../events.ts'
import { failedChunkUrl, isStaleChunkError } from '../stale-chunk.ts'

/* Сбой чанка в работающем приложении: перезагружать вкладку или нет. */

const ATTEMPTS_KEY = 'chunk-reload:attempts'
const ATTEMPTS_WINDOW_MS = 5 * 60_000
const MAX_ATTEMPTS = 3
/* Чанк пропал сразу после автоповтора — третья загрузка подряд его не вернёт. */
const COOLDOWN_MS = 10_000

/* В окне выката отвечают и старые, и новые поды: одна проверка могла попасть в старый, где чанк ещё лежит. */
const PROBES = 4
const PROBE_PAUSE_MS = 400

export interface ChunkGuardOptions {
  buildId: string
  /** Файл той же сборки. Safari упавший чанк не называет — тогда проверяем, живы ли файлы сборки вообще. */
  entryUrl: string | undefined
  /** Документ открыт автоповтором. */
  retried: boolean
  isLeaving: () => boolean
  /** Перезагрузить вкладку на `target`, без него — на текущую страницу. */
  reload: (target?: string) => void
  report: (detail: ChunkReloadBlockedEventDetail) => void
}

interface ChunkGuard {
  /**
   * Чанк не загрузился, но вкладка работает: перезагрузить её можно, только если чанка больше нет. `isAwaited: false` — это предзагрузка по
   * ссылке: её никто не ждёт, и вкладка со всем набранным остаётся как есть, а страницу откроет щелчок.
   */
  chunkFailed: (error: unknown, options: { isAwaited: boolean }) => Promise<void>
  /** Не открылась страница `target`. Клик уже не сработал — перезагружаем сразу на неё. */
  navigationFailed: (error: unknown, target: string) => void
}

/* 403 — так S3 без права на список отвечает на отсутствующий файл. HTML — оболочка SPA вместо чанка. */
function isMissing(answer: string): boolean {
  return answer === '404' || answer === '403' || answer.endsWith(' html')
}

/* Адрес — ровно тот, что упал: чанки прошлых сборок часто лежат только на CDN, и свой origin ответил бы о них 404. `no-store` — ответ
   нужен от сервера, а не из кеша. Без своих заголовков: с ними запрос к CDN потребовал бы preflight. */
async function probe(url: string): Promise<string> {
  try {
    const response = await fetch(url, { cache: 'no-store' })
    void response.body?.cancel()
    const isHtml = response.ok && (response.headers.get('content-type') ?? '').includes('text/html')
    return isHtml ? `${response.status} html` : String(response.status)
  } catch {
    return ''
  }
}

async function probeUntilMissing(url: string, answers: string[] = []): Promise<string[]> {
  if (answers.length > 0) {
    /* Не Promise.withResolvers: его нет в iOS < 17.4. */
    await new Promise((resolve) => {
      setTimeout(resolve, PROBE_PAUSE_MS)
    })
  }
  const next = [...answers, await probe(url)]
  return next.length === PROBES || next.some(isMissing) ? next : probeUntilMissing(url, next)
}

/* Сколько раз вкладка хотела перезагрузиться за окно, считая этот. Во встроенных браузерах (Telegram, Instagram) и приватных режимах
   бросает само обращение к `sessionStorage` — тогда от цикла защищает только пауза после автоповтора. */
function countAttempt(): number {
  const now = Date.now()
  try {
    const recent = (sessionStorage.getItem(ATTEMPTS_KEY) ?? '')
      .split(',')
      .map(Number)
      .filter((at) => now - at < ATTEMPTS_WINDOW_MS)
    recent.push(now)
    sessionStorage.setItem(ATTEMPTS_KEY, recent.join(','))
    return recent.length
  } catch {
    return 1
  }
}

export function createChunkGuard(options: ChunkGuardOptions): ChunkGuard {
  const { buildId, report } = options
  const startedAt = Date.now()
  /* Проверка, которая идёт: ждёт ли её исхода человек. */
  let current: { isAwaited: boolean } | undefined
  let isPrefetchChecked = false

  function reload(error: unknown, probes: string[], target?: string): void {
    if (options.retried && Date.now() - startedAt < COOLDOWN_MS) {
      report({ reason: 'cooldown', error, buildId })
      return
    }
    const attempts = countAttempt()
    if (attempts > MAX_ATTEMPTS) {
      report({ reason: 'circuit-breaker', error, probes, buildId, attempts, windowMs: ATTEMPTS_WINDOW_MS })
      return
    }
    options.reload(target)
  }

  return {
    async chunkFailed(error, { isAwaited }) {
      if (options.isLeaving() || !isStaleChunkError(error)) {
        return
      }
      /* Чанки пропадают разом, поэтому исход у всех один. */
      if (current !== undefined) {
        current.isAwaited ||= isAwaited
        return
      }
      /* Мышь, проведённая по меню, роняет их подряд: хватит одной проверки на документ. */
      if (!isAwaited && isPrefetchChecked) {
        return
      }
      isPrefetchChecked ||= !isAwaited
      const check = { isAwaited }
      current = check
      const url = failedChunkUrl(error) ?? options.entryUrl
      const probes = url === undefined ? [] : await probeUntilMissing(url)
      current = undefined
      /* Пока проверяли, вкладку уже перезагрузил упавший переход или человек ушёл сам. */
      if (options.isLeaving()) {
        return
      }
      if (!probes.some(isMissing)) {
        report({ reason: 'not-stale', error, probes, buildId })
      } else if (check.isAwaited) {
        reload(error, probes)
      }
    },
    navigationFailed(error, target) {
      if (!options.isLeaving() && isStaleChunkError(error)) {
        reload(error, [], target)
      }
    },
  }
}
