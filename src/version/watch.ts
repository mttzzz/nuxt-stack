/* Есть ли сборка новее и можно ли на неё перезагружаться — два вопроса и два источника. Новее ли — `builds/latest.json`: он на CDN, а
   старый под посреди выкатки ответил бы неправду. Можно ли — несколько HEAD самой страницы: пока поды отвечают по-разному, перезагрузка
   попала бы на старый. Но и согласные пробы могут все прийтись на старые поды, поэтому против `latest.json` одной сверки мало. */

/** Сборка пода, давшего ответ. */
export const BUILD_HEADER = 'x-app-build-id'

const PROBES = 4
/* Пауза между проверками одного вида: возвраты на вкладку и ответы API идут пачками. */
const GAP_MS = 15_000
const ANSWER_MS = 5_000
/* Через сколько вторая такая же сверка убеждает, что поды и правда на чужой сборке, когда `latest.json` называет свою. */
const CONFIRM_MS = 60_000

export type BuildStatus = 'current' | 'outdated'

export interface BuildWatchOptions {
  /** Сборка этой вкладки. */
  buildId: string
  /** Адрес `builds/latest.json` без query. */
  latestUrl: string
  /** Текущая страница: пробуем её, а не ручку за охраной. */
  pageUrl: () => string
  /** Поды отдают другую сборку. Один раз на сборку, пока они не вернутся на свою. */
  onNewBuild: (buildId: string) => void
  /** `fetch` без обёрток вкладки: пробы не должны заводить проверку заново. */
  request: (url: string, init: RequestInit) => Promise<Response>
}

export interface BuildWatch {
  /** `latest.json`, при расхождении или непроверенной находке — пробы. Не чаще раза в 15 с; пока проверка идёт, отдаёт её же. */
  poll: () => Promise<unknown>
  /**
   * То же после сломанной отрисовки, со своей паузой: опрос мог только что видеть прежние поды, а чинить страницу надо сейчас. Одна на
   * пачку ошибок.
   */
  recheck: () => Promise<unknown>
  /** Ответ пода назвал не ту сборку, которую вкладка считает текущей: пробы сразу — откат выкатки `latest.json` не выдаёт. */
  suspect: (buildId: string) => Promise<unknown>
  /** Свежие `latest.json` и пробы, без паузы. CDN не ответил за 5 с — `current`. */
  status: () => Promise<BuildStatus>
  /** Сборка, на которой сошлись поды, если она не своя. */
  newBuild: () => string | undefined
}

export function createBuildWatch({ buildId, latestUrl, pageUrl, onNewBuild, request }: BuildWatchOptions): BuildWatch {
  let found: string | undefined
  /* Чужая сборка, на которой поды сошлись против `latest.json`, и когда это увидели впервые. */
  let doubted: { build: string; at: number } | undefined
  let polledAt = Number.NEGATIVE_INFINITY
  let probedAt = Number.NEGATIVE_INFINITY
  let polling: Promise<void> | undefined
  let probing: Promise<string | undefined> | undefined
  let recheckedAt = Number.NEGATIVE_INFINITY
  let rechecking: Promise<void> | undefined

  /* Срок на запрос и чтение тела. Не `AbortSignal.timeout`: его нет в Chromium до 103, `catch` проглотил бы TypeError, и такая вкладка
     молча не узнала бы о выкатке. */
  async function answerOf<Result>(
    url: string,
    init: RequestInit,
    read: (response: Response) => Result,
  ): Promise<Awaited<Result>> {
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), ANSWER_MS)
    try {
      return await read(await request(url, { ...init, cache: 'no-store', signal: abort.signal }))
    } finally {
      clearTimeout(timer)
    }
  }

  async function latest(): Promise<string | undefined> {
    try {
      const meta: unknown = await answerOf(`${latestUrl}?${String(Date.now())}`, {}, (response) =>
        response.ok ? response.json() : undefined,
      )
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
      return await answerOf(pageUrl(), { method: 'HEAD' }, (response) => response.headers.get(BUILD_HEADER) ?? '')
    } catch {
      return ''
    }
  }

  /* Сборка, на которой сошлись все ответившие поды; `undefined` — разошлись или не ответил никто. `named` — сборка из `latest.json`,
     если её уже спросили. */
  async function verify(named?: string): Promise<string | undefined> {
    const at = Date.now()
    probedAt = at
    const answers = await Promise.all(Array.from({ length: PROBES }, probe))
    const [fleet, ...others] = new Set(answers.filter((answer) => answer !== ''))
    if (fleet === undefined) return undefined
    if (others.length > 0) {
      doubted = undefined
      return undefined
    }
    if (fleet === buildId) {
      found = undefined
      doubted = undefined
    } else if (fleet !== found) {
      const id = named ?? (await latest())
      /* Свою `latest.json` называет после отката — и в начале выкатки, когда все пробы попали на старые поды. Молчит — не отличить. */
      if (id === undefined || id === buildId) {
        if (doubted?.build !== fleet) doubted = { build: fleet, at }
        if (at - doubted.at < CONFIRM_MS) return fleet
      }
      doubted = undefined
      found = fleet
      onNewBuild(fleet)
    }
    return fleet
  }

  function probeFleet(named?: string): Promise<string | undefined> {
    probing ??= verify(named).finally(() => {
      probing = undefined
    })
    return probing
  }

  async function ask(): Promise<void> {
    const id = await latest()
    if ((id !== undefined && id !== buildId) || doubted !== undefined) await probeFleet(id)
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
    recheck() {
      if (rechecking === undefined || Date.now() - recheckedAt >= GAP_MS) {
        recheckedAt = Date.now()
        rechecking = ask()
      }
      return rechecking
    },
    suspect(build) {
      /* Свою в ответе слушаем, только пока считаем вышедшей другую: поды могли вернуться. */
      if (build === (found ?? buildId)) return Promise.resolve()
      return probing ?? (Date.now() - probedAt >= GAP_MS ? probeFleet() : Promise.resolve())
    },
    async status() {
      const id = await latest()
      if ((id === undefined || id === buildId) && found === undefined) return 'current'
      /* Слово подов главнее `latest.json`: все на своей сборке — `current`. Разошлись — `outdated`: сокет мог сесть на новый. */
      return (await probeFleet(id)) === buildId ? 'current' : 'outdated'
    },
    newBuild: () => found,
  }
}
