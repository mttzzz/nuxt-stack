import postgres from 'postgres'

/** Создаёт БД, если её нет. `adminUrl` — служебная БД того же сервера. */
export async function ensureDatabase(adminUrl: string, name: string): Promise<void> {
  if (!/^\w+$/u.test(name)) throw new Error(`Имя БД «${name}»: допустимы латиница, цифры и подчёркивание`)
  const sql = postgres(adminUrl, { max: 1, prepare: false, onnotice: () => {} })
  const isCreated = async (): Promise<boolean> =>
    (await sql`select 1 from pg_database where datname = ${name}`).length > 0
  try {
    if (!(await isCreated())) await sql.unsafe(`create database "${name}"`)
  } catch (error) {
    /* Её успел создать соседний процесс: код ошибки зависит от того, на каком шаге они столкнулись. */
    if (!(await isCreated())) throw error
  } finally {
    await sql.end({ timeout: 5 })
  }
}
