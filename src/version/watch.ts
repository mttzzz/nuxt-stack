/* Есть ли сборка новее и можно ли на неё перезагружаться — два вопроса и два источника. Новее ли — `builds/latest.json`: он на CDN, а
   старый под посреди выкатки ответил бы неправду. Можно ли — несколько HEAD самой страницы: пока поды отвечают по-разному, перезагрузка
   попала бы на старый. */

/** Сборка пода, давшего ответ. */
export const BUILD_HEADER = 'x-app-build-id'

const PROBES = 4
/* Пауза между проверками одного вида: возвраты на вкладку и ответы API идут пачками. */
const GAP_MS = 15_000
const ANSWER_MS = 5_000

export type BuildStatus = 'current' | 'outdated'

export interface BuildWatchOptions {
  /** Сборка этой вкладки. */
  buildId: string
  /** Адрес `builds/latest.json` без query. */
  latestUrl: string
  /** Текущая страница: пробуем её, а не ручку за охраной. */
  pageUrl: () => string
  /** Все ответившие поды отдают другую сборку. Один раз на сборку. */
  onNewBuild: (buildId: string) => void
  /** `fetch` без обёрток вкладки: пробы не должны заводить проверку заново. */
  request: (url: string, init: RequestInit) => Promise<Response>
}

export interface BuildWatch {
  /** `latest.json`, при расхождении — пробы. Не чаще раза в 15 с; пока проверка идёт, отдаёт её же. */
  poll: () => Promise<void>
  /** Ответ пода назвал другую сборку: пробы без `latest.json` — откат выкатки он не выдаёт. */
  suspect: (buildId: string) => Promise<void>
  /** Свежий `latest.json` сейчас, без паузы: не ответил за 5 с — `current`. */
  status: () => Promise<BuildStatus>
  /** Сборка, на которой сошлись поды, если она не своя. */
  newBuild: () => string | undefined
}

export function createBuildWatch({ buildId, latestUrl, pageUrl, onNewBuild, request }: BuildWatchOptions): BuildWatch {
  let found: string | undefined
  let polledAt = Number.NEGATIVE_INFINITY
  let probedAt = Number.NEGATIVE_INFINITY
  let polling: Promise<void> | undefined
  let probing: Promise<void> | undefined

  async function latest(): Promise<string | undefined> {
    try {
      const response = await request(`${latestUrl}?${String(Date.now())}`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(ANSWER_MS),
      })
      const meta: unknown = response.ok ? await response.json() : undefined
      return typeof meta === 'object' && meta !== null && 'id' in meta && typeof meta.id === 'string'
        ? meta.id
        : undefined
    } catch {
      /* Нет сети или CDN занят: следующий тик. */
      return undefined
    }
  }

  async function probe(): Promise<string> {
    try {
      const response = await request(pageUrl(), {
        method: 'HEAD',
        cache: 'no-store',
        signal: AbortSignal.timeout(ANSWER_MS),
      })
      return response.headers.get(BUILD_HEADER) ?? ''
    } catch {
      return ''
    }
  }

  async function verify(): Promise<void> {
    probedAt = Date.now()
    const answers = await Promise.all(Array.from({ length: PROBES }, probe))
    const [fleet, ...others] = new Set(answers.filter((answer) => answer !== ''))
    if (fleet === undefined || others.length > 0) return
    if (fleet === buildId) {
      found = undefined
    } else if (fleet !== found) {
      found = fleet
      onNewBuild(fleet)
    }
  }

  function probeFleet(): Promise<void> {
    probing ??= verify().finally(() => {
      probing = undefined
    })
    return probing
  }

  async function ask(): Promise<void> {
    const id = await latest()
    if (id !== undefined && id !== buildId) await probeFleet()
  }

  return {
    poll() {
      if (polling === undefined && Date.now() - polledAt >= GAP_MS) {
        polledAt = Date.now()
        polling = ask().finally(() => {
          polling = undefined
        })
      }
      return polling ?? probing ?? Promise.resolve()
    },
    suspect(build) {
      if (build === buildId || build === found) return Promise.resolve()
      return probing ?? (Date.now() - probedAt >= GAP_MS ? probeFleet() : Promise.resolve())
    },
    async status() {
      const id = await latest()
      if (id !== undefined && id !== buildId) {
        if (Date.now() - probedAt >= GAP_MS) void probeFleet()
        return 'outdated'
      }
      return found === undefined ? 'current' : 'outdated'
    },
    newBuild: () => found,
  }
}
