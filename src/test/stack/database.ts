import postgres from 'postgres'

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
