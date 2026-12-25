/* События окна, которыми guard сообщает о том, чего не починил сам. Имена и поля — контракт с отчётами в Sentry (src/sentry). */

/** Чанк не загрузился или приложение не стартует, а перезагрузки не будет. */
export const CHUNK_RELOAD_BLOCKED_EVENT = 'app:chunk-reload-blocked'

/** Приложение не смонтировалось за отведённое видимое время. */
export const LOAD_TIMEOUT_EVENT = 'app:load-timeout'

/** Щелчок не открыл страницу, и новый документ сейчас тоже не придёт: связи нет. Вкладка осталась как была. */
export const PAGE_UNREACHABLE_EVENT = 'app:page-unreachable'

export interface PageUnreachableDetail {
  /** Открыть ту же страницу ещё раз. */
  retry: () => void
}

/** Чанк лежит на месте или сервер не ответил: рабочую вкладку не трогаем. */
interface NotStaleDetail {
  reason: 'not-stale'
  error: unknown
  /** Ответы на проверку адреса чанка по порядку: `''` — ответа нет, иначе HTTP-статус (`'200'`, `'404'`, `'200 html'`). */
  probes: string[]
  buildId: string
}

/** Чанка нет, но перезагрузок за окно уже слишком много. У упавшего перехода проверки нет: `probes: []`. */
interface CircuitBreakerDetail {
  reason: 'circuit-breaker'
  error: unknown
  probes: string[]
  buildId: string
  attempts: number
  windowMs: number
}

/** Чанка нет, а эту страницу только что открыла перезагрузка guard'а: ещё одна не поможет. */
interface CooldownDetail {
  reason: 'cooldown'
  error: unknown
  buildId: string
}

/** Браузер без import maps: приложение не стартует, показан экран. */
interface UnsupportedBrowserDetail {
  reason: 'unsupported-browser'
  missing: 'importmap'
}

/** Что не загрузилось: чанк (динамический импорт) или entry (`<script type="module">`). */
type RetryFailedKind = 'chunk' | 'entry'

/** Страница не загрузилась и после автоповтора: показан экран «Страница не загрузилась». Один раз за документ. */
interface RetryFailedDetail {
  reason: 'retry-failed'
  kind: RetryFailedKind
  /** У `entry` ошибки нет: событие `error` скрипта её не несёт. */
  error?: unknown
  /** Адрес упавшего скрипта entry. */
  url?: string
}

export type ChunkReloadBlockedEventDetail =
  | NotStaleDetail
  | CircuitBreakerDetail
  | CooldownDetail
  | UnsupportedBrowserDetail
  | RetryFailedDetail

/** `network` — не пришли ресурсы или сам документ; `boot` — всё пришло, а приложение не поднялось. */
type LoadTimeoutStage = 'network' | 'boot'

/** Ошибка до монтирования: `error` окна или `unhandledrejection`. */
interface LoadTimeoutError {
  /** До 200 символов. */
  message: string
  /** `host + pathname:строка:колонка`, если браузер их назвал. */
  source?: string
}

export interface LoadTimeoutDetail {
  reason: 'load-timeout'
  /** Порог видимого ожидания (`loadTimeoutMs`). */
  timeoutMs: number
  /** Сколько вкладка пробыла на экране. */
  visibleMs: number
  /** Сколько была скрыта, заморожена или спала. */
  hiddenMs: number
  /** С открытия документа, а если приложение ждало сессию — с конца ожидания. Предыдущие два — за то же время. */
  elapsedMs: number
  /** Адрес, с которым документ открыли: по `sdg-retry` в нём видно автоповтор. */
  url: string
  /** Что не загрузилось, если сбой уже видели. */
  kind?: RetryFailedKind
  stage: LoadTimeoutStage
  /** Только у `network`: хост первого зависшего ресурса, а если ждём сам документ — хост страницы. */
  host?: string
  readyState: string
  online: boolean
  /** До пяти зависших ресурсов, `host + pathname` без query: в нём бывают токены. */
  pending: string[]
  pendingCount: number
  criticalCount: number
  vueMounted: boolean
  /** `false` при `readyState: 'complete'` — загрузку остановили до запуска entry. */
  domContentLoaded: boolean
  /** Первые три. */
  errors: LoadTimeoutError[]
}
