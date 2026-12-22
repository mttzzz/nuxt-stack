import { afterAll, afterEach, expect } from 'bun:test'
import net from 'node:net'
import { relative } from 'node:path'

import { applyEnvTestFallback } from './env.ts'

/* Клиенту базы адрес нужен уже на импорте, а соединяется он лениво: юнит получает тот, по которому никто не отвечает. */
const DEAD_DATABASE_URL = 'postgres://unit:unit@127.0.0.1:1/unit'
/* Базы, которые тесту можно ломать: дорожки (`_dev`, `_w<N>`) и тестовые. */
const TEST_DATABASE = /(?:^|_)(?:dev|test|w\d+)$/u
const LOCAL_PROTOCOLS: Record<string, true> = {
  'data:': true,
  'blob:': true,
  'file:': true,
  'ws+unix:': true,
  'wss+unix:': true,
}
const NETWORK_HINT = 'Подставьте двойник клиента или fetch: наружу юниты не ходят'
const DATABASE_HINT = 'Это база тестов, а файл её не просил: allowDatabase() из @mttzzz/nuxt-stack/test/unit'

interface Unit {
  /** `POSTGRES_URL` окружения до подмены. */
  databaseUrl: string | undefined
  /** `хост:порт` той базы: пускают к нему только файлы с `allowDatabase`, даже если он локальный. */
  database: string | undefined
  /** Файл → адреса базы, которые он попросил. */
  allowed: Map<string, Set<string>>
  /** Отказы, за которые тест ещё не упал. */
  blocked: string[]
}

let unit: Unit | undefined

function isLoopback(hostname: string): boolean {
  const host = hostname.toLowerCase().replaceAll(/^\[|\]$/gu, '')
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  return host === '::1' || host === '::' || host === '0.0.0.0' || /^127(?:\.\d{1,3}){3}$/u.test(host)
}

const addressOf = (host: string, port: number): string =>
  `${isLoopback(host) ? 'localhost' : host.toLowerCase()}:${String(port)}`

const testFile = (): string => relative(process.cwd(), Bun.main)

/* Отказ и бросается на месте, и запоминается: проглоченный `catch`-ом, он всё равно уронит тест. */
function refuse(current: Unit, what: string, hint: string): Error {
  const name = expect.getState().currentTestName
  const where = name === undefined ? testFile() : `тест «${name}», ${testFile()}`
  const error = new Error(`Юнит-тест пошёл в сеть: ${what} (${where}). ${hint}`)
  current.blocked.push(error.message)
  return error
}

function refuseTcp(current: Unit, host: string, port: number): Error {
  const hint = addressOf(host, port) === current.database ? DATABASE_HINT : NETWORK_HINT
  return refuse(current, `TCP ${host}:${String(port)}`, hint)
}

function isOpen(current: Unit, host: string, port: number): boolean {
  const address = addressOf(host, port)
  if (current.allowed.get(Bun.main)?.has(address) === true) return true
  return address !== current.database && isLoopback(host)
}

function isLocalUrl(url: string): boolean {
  /* Негодный адрес отклонит сам вызов. */
  if (!URL.canParse(url)) return true
  const { protocol, hostname } = new URL(url)
  return protocol in LOCAL_PROTOCOLS || isLoopback(hostname)
}

/** Куда соединяется `net.Socket#connect`: `(options)`, `(port, host)` или уже разобранный `[[options, cb]]`. Путь — unix-сокет. */
function tcpTarget(args: readonly unknown[]): { host: string; port: number } | undefined {
  const [head] = args
  const first: unknown = Array.isArray(head) ? head[0] : head
  if (typeof first === 'object' && first !== null) {
    if ('path' in first && first.path) return undefined
    const host = 'host' in first && typeof first.host === 'string' ? first.host : 'localhost'
    return { host, port: 'port' in first ? Number(first.port) : 0 }
  }
  const port = Number(first)
  if (!Number.isInteger(port)) return undefined
  return { host: typeof args[1] === 'string' ? args[1] : 'localhost', port }
}

function guardFetch(current: Unit): void {
  const realFetch = globalThis.fetch
  const guarded = (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input)
    if ((init !== undefined && 'unix' in init) || isLocalUrl(url)) return realFetch(input, init)
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET')
    return Promise.reject(refuse(current, `${method} ${url}`, NETWORK_HINT))
  }
  /* `preconnect` — только подсказка клиенту, а соединение открыл бы настоящее. */
  Object.assign(globalThis, { fetch: Object.assign(guarded, { preconnect: () => {} }) })
}

/** Аргументы `Bun.SQL(url?, options?)` или `Bun.SQL(options?)`: чужой адрес — отказ, а без адреса — тот, что никуда не ведёт. */
function sqlArguments(current: Unit, args: readonly unknown[]): unknown[] {
  const [first, second] = args
  const byUrl = typeof first === 'string' || first instanceof URL
  const options: Partial<Record<'adapter' | 'filename' | 'path' | 'url' | 'hostname' | 'host' | 'port', unknown>> =
    (byUrl ? second : first) ?? {}
  const address = byUrl ? first : options.url
  const url = typeof address === 'string' || address instanceof URL ? String(address) : ''
  const parsed = URL.canParse(url) ? new URL(url) : undefined
  /* sqlite и unix-сокет по сети никуда не идут. */
  const isLocalFile =
    options.adapter === 'sqlite' ||
    options.filename !== undefined ||
    options.path !== undefined ||
    /^(?:sqlite:|file:|:memory:)/u.test(url) ||
    (parsed?.searchParams.get('host')?.startsWith('/') ?? false)
  if (isLocalFile) return [...args]
  const host = options.hostname ?? options.host ?? parsed?.hostname
  /* Без адреса Bun сам берёт его из окружения (`DATABASE_URL` и прочие) — там бывает настоящая база. */
  if (typeof host !== 'string' || host === '') return [DEAD_DATABASE_URL, { ...options, url: undefined }]
  const port = Number(options.port ?? (parsed?.port || (url.startsWith('mysql') ? 3306 : 5432)))
  if (!isOpen(current, host, port)) throw refuseTcp(current, host, port)
  return [...args]
}

/* Bun.SQL — нативный клиент мимо node:net: адрес проверяем при создании клиента. */
function guardSql(current: Unit): void {
  const RealSql = Bun.SQL
  Object.assign(Bun, {
    SQL: new Proxy(RealSql, {
      construct: (target, args) => Reflect.construct(target, sqlArguments(current, args)),
      apply: (target, self, args) => Reflect.apply(target, self, sqlArguments(current, args)),
    }),
    /* Клиент по умолчанию берёт адрес из окружения. */
    sql: new RealSql(DEAD_DATABASE_URL),
  })
}

function guardSockets(current: Unit): void {
  /* Через него идут node:net, node:tls, node:http и всё на них: клиенты Postgres и Redis, почта. */
  // oxlint-disable-next-line typescript/unbound-method -- зовётся с тем же this через Reflect.apply
  const realSocketConnect = net.Socket.prototype.connect
  Object.assign(net.Socket.prototype, {
    connect(this: net.Socket, ...args: unknown[]): unknown {
      const target = tcpTarget(args)
      if (target === undefined || isOpen(current, target.host, target.port)) {
        return Reflect.apply(realSocketConnect, this, args)
      }
      const error = refuseTcp(current, target.host, target.port)
      /* Отказ соединения сокет отдаёт событием: бросок отсюда клиенты не ждут. */
      process.nextTick(() => this.destroy(error))
      return this
    },
  })

  const realConnect = Bun.connect
  Object.assign(Bun, {
    connect(options: { unix?: string; hostname?: string; port?: number }): unknown {
      const { unix, hostname = 'localhost', port = 0 } = options
      if (unix !== undefined || isOpen(current, hostname, port)) return Reflect.apply(realConnect, Bun, [options])
      return Promise.reject(refuseTcp(current, hostname, port))
    },
  })

  const RealWebSocket = globalThis.WebSocket
  Object.assign(globalThis, {
    WebSocket: class extends RealWebSocket {
      constructor(...args: ConstructorParameters<typeof WebSocket>) {
        const url = String(args[0])
        if (!isLocalUrl(url)) throw refuse(current, `WebSocket ${url}`, NETWORK_HINT)
        super(...args)
      }
    },
  })
}

function report(current: Unit): void {
  const blocked = current.blocked.splice(0)
  if (blocked.length > 0) throw new Error(blocked.join('\n'))
}

/**
 * Прелоад юнитов `bun test`: вызов из прелоада проекта. `.env.test` — запасные значения, `BUN_UNIT_TEST=1`, `POSTGRES_URL` ведёт в
 * никуда, а `fetch`, `WebSocket`, `Bun.connect`, `Bun.SQL` и сокеты node пускают только на loopback. Отказ роняет тест, даже
 * проглоченный.
 */
export function unitPreload(): void {
  applyEnvTestFallback()
  process.env.BUN_UNIT_TEST = '1'
  const databaseUrl = process.env.POSTGRES_URL
  process.env.POSTGRES_URL = DEAD_DATABASE_URL
  let database: string | undefined
  if (databaseUrl && URL.canParse(databaseUrl)) {
    const { hostname, port } = new URL(databaseUrl)
    database = addressOf(hostname, Number(port || 5432))
  }
  const current: Unit = { databaseUrl, database, allowed: new Map(), blocked: [] }
  unit = current
  guardFetch(current)
  guardSockets(current)
  guardSql(current)
  afterEach(() => report(current))
  afterAll(() => report(current))
}

/* `хост` или `хост:порт`. Адрес целиком или с базой значил бы, что её имя кто-то проверил. */
function directAddress(direct: string): string {
  const url = URL.canParse(`tcp://${direct}`) ? new URL(`tcp://${direct}`) : undefined
  if (url === undefined || url.host.toLowerCase() !== direct.toLowerCase()) {
    throw new Error("allowDatabase: direct — «хост:порт» той же базы мимо пулера, например 'postgres.example.com:5432'")
  }
  return addressOf(url.hostname, Number(url.port || 5432))
}

export interface AllowDatabaseOptions {
  /** `хост:порт` той же базы мимо пулера: роль, которую завёл сам тест, пулер не знает. */
  direct?: string
}

/**
 * Файлу нужна настоящая база: адрес из `POSTGRES_URL` окружения, соединения с ней разрешены до конца этого файла. Нет адреса или база
 * не тестовая — ошибка, а не пропуск: файл без базы прошёл бы зелёным, ничего не проверив.
 */
export function allowDatabase({ direct }: AllowDatabaseOptions = {}): string {
  if (unit === undefined) throw new Error('allowDatabase() без unitPreload(): прелоад юнитов не подключён')
  const { databaseUrl } = unit
  if (!databaseUrl) {
    throw new Error(
      `${testFile()} просит базу, а POSTGRES_URL не задан: юнитам с базой нужна тестовая (в дорожке она есть)`,
    )
  }
  const { hostname, pathname } = new URL(databaseUrl)
  const name = decodeURIComponent(pathname.slice(1))
  if (!TEST_DATABASE.test(name)) {
    throw new Error(
      `POSTGRES_URL — база «${name}» на ${hostname}: тестовая называется …_dev, …_test или …_w<N>, эту юнит не тронет`,
    )
  }
  const addresses = unit.allowed.get(Bun.main) ?? new Set()
  if (unit.database !== undefined) addresses.add(unit.database)
  if (direct !== undefined) addresses.add(directAddress(direct))
  unit.allowed.set(Bun.main, addresses)
  return databaseUrl
}
