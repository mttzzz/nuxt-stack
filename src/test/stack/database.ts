import postgres from 'postgres'

import { pastPooler } from './address.ts'

const NO_SESSION =
  'база стенда отвечает через пулер в режиме transaction, а здесь нужна своя сессия: дайте прямой адрес того же Postgres ' +
  'переменными HOSTSTACK_DB_DIRECT_HOST и HOSTSTACK_DB_DIRECT_PORT (в дорожке — в [env] файла lanes/lane.toml)'

/* A pooler in transaction mode gives each statement whichever server connection is free: two clients share one, or one moves from one to
   another. */
async function requireSession(url: string): Promise<void> {
  const connect = (): postgres.Sql => postgres(url, { max: 1, onnotice: () => {} })
  const [one, other] = [connect(), connect()]
  const serverOf = async (on: postgres.Sql): Promise<number> => {
    const [found] = await on<Array<{ pid: number }>>`select pg_backend_pid() as pid`
    return found!.pid
  }
  try {
    /* Somebody else's statement may come in between: a few times over. */
    for (let round = 0; round < 3; round += 1) {
      const first = await serverOf(one)
      const second = await serverOf(one)
      if (second !== first || (await serverOf(other)) === second) throw new Error(NO_SESSION)
    }
  } finally {
    await Promise.all([one.end({ timeout: 1 }), other.end({ timeout: 1 })])
  }
}

/**
 * The address of the same database that keeps a session: past the pooler, where the environment says how. Refuses a pooler in transaction
 * mode: behind it a lock or a setting of a session stays on a server connection its owner may never meet again, and what waits for that
 * lock, the undo of a killed client's change among it, waits for as long as the pooler lives.
 */
export async function sessionAddress(url: string): Promise<string> {
  const address = pastPooler(url)
  await requireSession(address)
  return address
}

/** Creates the DB if it doesn't exist. `adminUrl` is a service DB on the same server. */
export async function ensureDatabase(adminUrl: string, name: string): Promise<void> {
  if (!/^\w+$/u.test(name)) throw new Error(`Имя БД «${name}»: допустимы латиница, цифры и подчёркивание`)
  const sql = postgres(adminUrl, { max: 1, prepare: false, onnotice: () => {} })
  const isCreated = async (): Promise<boolean> =>
    (await sql`select 1 from pg_database where datname = ${name}`).length > 0
  try {
    if (!(await isCreated())) await sql.unsafe(`create database "${name}"`)
  } catch (error) {
    /* A neighboring process managed to create it: the error code depends on the step at which they collided. */
    if (!(await isCreated())) throw error
  } finally {
    await sql.end({ timeout: 5 })
  }
}
