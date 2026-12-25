import { afterAll, afterEach, expect } from 'bun:test'
import net from 'node:net'
import { relative } from 'node:path'

import { applyEnvTestFallback, TEST_DATABASE } from './env.ts'

/* The database client needs the address already at import, but connects lazily: a unit test gets one where nobody answers. */
const DEAD_DATABASE_URL = 'postgres://unit:unit@127.0.0.1:1/unit'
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
  /** `POSTGRES_URL` of the environment before the substitution. */
  databaseUrl: string | undefined
  /** `host:port` of that database: only files with `allowDatabase` are let through to it, even if it is local. */
  database: string | undefined
  /** File → database addresses it has requested. */
  allowed: Map<string, Set<string>>
  /** Refusals for which the test has not failed yet. */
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

/* The refusal is both thrown on the spot and remembered: even if a `catch` swallows it, it will still fail the test. */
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
  /* The call itself will reject an invalid address. */
  if (!URL.canParse(url)) return true
  const { protocol, hostname } = new URL(url)
  return protocol in LOCAL_PROTOCOLS || isLoopback(hostname)
}

/** Where `net.Socket#connect` connects: `(options)`, `(port, host)` or the already parsed `[[options, cb]]`. A path is a unix socket. */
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
  /* `preconnect` is only a hint to the client, but it would open a real connection. */
  Object.assign(globalThis, { fetch: Object.assign(guarded, { preconnect: () => {} }) })
}

/** Args of `Bun.SQL(url?, options?)` or `Bun.SQL(options?)`: a foreign address is refused; with none, one that leads nowhere is used. */
function sqlArguments(current: Unit, args: readonly unknown[]): unknown[] {
  const [first, second] = args
  const byUrl = typeof first === 'string' || first instanceof URL
  const options: Partial<Record<'adapter' | 'filename' | 'path' | 'url' | 'hostname' | 'host' | 'port', unknown>> =
    (byUrl ? second : first) ?? {}
  const address = byUrl ? first : options.url
  const url = typeof address === 'string' || address instanceof URL ? String(address) : ''
  const parsed = URL.canParse(url) ? new URL(url) : undefined
  /* sqlite and a unix socket do not go anywhere over the network. */
  const isLocalFile =
    options.adapter === 'sqlite' ||
    options.filename !== undefined ||
    options.path !== undefined ||
    /^(?:sqlite:|file:|:memory:)/u.test(url) ||
    (parsed?.searchParams.get('host')?.startsWith('/') ?? false)
  if (isLocalFile) return [...args]
  const host = options.hostname ?? options.host ?? parsed?.hostname
  /* Without an address Bun takes it from the environment itself (`DATABASE_URL` and others), and a real database may be there. */
  if (typeof host !== 'string' || host === '') return [DEAD_DATABASE_URL, { ...options, url: undefined }]
  const port = Number(options.port ?? (parsed?.port || (url.startsWith('mysql') ? 3306 : 5432)))
  if (!isOpen(current, host, port)) throw refuseTcp(current, host, port)
  return [...args]
}

/* Bun.SQL is a native client that bypasses node:net: we check the address when the client is created. */
function guardSql(current: Unit): void {
  const RealSql = Bun.SQL
  Object.assign(Bun, {
    SQL: new Proxy(RealSql, {
      construct: (target, args) => Reflect.construct(target, sqlArguments(current, args)),
      apply: (target, self, args) => Reflect.apply(target, self, sqlArguments(current, args)),
    }),
    /* The default client takes the address from the environment. */
    sql: new RealSql(DEAD_DATABASE_URL),
  })
}

function guardSockets(current: Unit): void {
  /* node:net, node:tls, node:http and everything on top of them go through it: Postgres and Redis clients, mail. */
  const realSocketConnect = net.Socket.prototype.connect
  Object.assign(net.Socket.prototype, {
    connect(this: net.Socket, ...args: unknown[]): unknown {
      const target = tcpTarget(args)
      if (target === undefined || isOpen(current, target.host, target.port)) {
        return Reflect.apply(realSocketConnect, this, args)
      }
      const error = refuseTcp(current, target.host, target.port)
      /* A socket reports a refused connection as an event: clients do not expect a throw from here. */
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
 * Preload for `bun test` unit tests: call it from the project's preload. `.env.test` provides fallback values,
 * `BUN_UNIT_TEST=1`, `POSTGRES_URL` points nowhere, and `fetch`, `WebSocket`, `Bun.connect`, `Bun.SQL` and
 * node sockets are allowed to reach loopback only. A refusal fails the test, even if it is swallowed.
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

/* `host` or `host:port`. A full URL or one with a database would imply that someone checked the database name. */
function directAddress(direct: string): string {
  const url = URL.canParse(`tcp://${direct}`) ? new URL(`tcp://${direct}`) : undefined
  if (url === undefined || url.host.toLowerCase() !== direct.toLowerCase()) {
    throw new Error("allowDatabase: direct — «хост:порт» той же базы мимо пулера, например 'postgres.example.com:5432'")
  }
  return addressOf(url.hostname, Number(url.port || 5432))
}

export interface AllowDatabaseOptions {
  /** `host:port` of the same database bypassing the pooler: the pooler does not know a role the test itself created. */
  direct?: string
}

/**
 * The file needs a real database: the address comes from the environment's `POSTGRES_URL`, connections to it
 * are allowed until the end of this file. No address, or a non-test database, is an error, not a skip:
 * a file without a database would pass green having checked nothing.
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
