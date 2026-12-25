import { afterEach, describe, expect, it } from 'bun:test'
import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import postgres from 'postgres'

import { stackAddress } from '../../src/test/stack/address.ts'
import { createFakeProject, type FakeProject } from './helpers/fake-project.ts'
import { freePort, runCli, type Running, startBun, startCli } from './helpers/process.ts'

/* The `test:server` and `test:down` commands end to end, with the lane's real Postgres. */

const DB_BASE = `${process.env.HOSTSTACK_DB_BASE ?? 'nuxt_stack'}_serve`
/* This is what a developer's environment looks like: real secrets next to the lane's addresses. */
const ENV = { HOSTSTACK_DB_BASE: DB_BASE, NUXT_SECRET: 'real', NUXT_KEPT: 'real', API_KEY: 'real', POSTGRES_URL: 'dev' }

const projects: FakeProject[] = []

async function createProject(stackOptions?: string): Promise<FakeProject> {
  const project = createFakeProject(await freePort(), stackOptions)
  projects.push(project)
  return project
}

const admin = () => postgres(stackAddress(0, '').postgresUrlFor('postgres'), { max: 1, onnotice: () => {} })

afterEach(async () => {
  for (const project of projects.splice(0)) {
    await runCli(project.root, ['test:down'], ENV)
    project.remove()
  }
  const sql = admin()
  await sql.unsafe(`drop database if exists "${DB_BASE}_w1" with (force)`)
  await sql.end()
})

const serverEnv = async ({ port }: FakeProject): Promise<Record<string, string>> => {
  const response = await fetch(`http://127.0.0.1:${port}/env`)
  const env: Record<string, string> = await response.json()
  return env
}

/* An e2e run that still holds a browser. On SIGTERM it opens a page: this proves the browser is alive. */
const BROWSER_RUN = `import { chromium } from '${join(import.meta.dirname, '../../node_modules/playwright-core')}'
const browser = await chromium.launch({ handleSIGTERM: false })
browser.on('disconnected', () => process.exit(0))
process.on('SIGTERM', async () => {
  await browser.newPage()
  console.log('браузер жив')
  await browser.close()
})
console.log('браузер запущен')
`

async function startBrowser({ root, write }: FakeProject): Promise<Running> {
  write('test/browser.ts', BROWSER_RUN)
  const running = startBun(root, ['test/browser.ts'])
  await running.printed('браузер запущен')
  return running
}

describe('nuxt-stack test:down', () => {
  it('гасит браузеры Playwright своего чекаута, а чужие не трогает', async () => {
    const [own, other] = [await createProject(), await createProject()]
    const [ownBrowser, otherBrowser] = [await startBrowser(own), await startBrowser(other)]

    await runCli(own.root, ['test:down'], ENV)

    expect(await ownBrowser.exited).toBe(0)
    otherBrowser.kill('SIGTERM')
    await otherBrowser.printed('браузер жив')
    await otherBrowser.exited
  })
})

describe('nuxt-stack test:server', () => {
  it('собирает, мигрирует и поднимает сервер; настоящие секреты не попадают ни в сборку, ни в базу, ни в сервер', async () => {
    const project = await createProject()
    /* Not `0` as in the lane: a value hardcoded in the code would pass the check even without the environment. */
    const cache = { BUN_RUNTIME_TRANSPILER_CACHE_PATH: join(project.root, '.tmp/transpiler') }
    const server = startCli(project.root, ['test:server'], { ...ENV, ...cache })
    await server.printed(`preview ready on :${project.port}`)

    const callback = `http://127.0.0.1:${project.port}/callback`
    const expected = {
      NUXT_SECRET: 'dummy',
      NUXT_KEPT: 'real',
      NUXT_CALLBACK_URL: callback,
      POSTGRES_URL: expect.stringContaining(`/${DB_BASE}_w1`),
    }
    const built = project.readJson('.output/build-env.json')
    const served = await serverEnv(project)
    expect(built).toMatchObject({ ...expected, NODE_ENV: 'production' })
    expect(served).toMatchObject({ ...expected, ...cache, NODE_ENV: 'test', PREPARED_FOR: `${DB_BASE}_w1` })
    /* A key that `.env.test` lacks: it has nowhere to get its own value from, and the real one must not be there. */
    expect([built.API_KEY, served.API_KEY]).toEqual([undefined, undefined])

    const sql = postgres(stackAddress(0, '').postgresUrlFor(`${DB_BASE}_w1`), { max: 1 })
    expect([...(await sql`select secret, callback from migrated`)]).toEqual([{ secret: 'dummy', callback }])
    await sql.end()
  })

  it('второй запуск не собирает заново, берёт живой сервер и держится, пока его не погасят', async () => {
    const project = await createProject()
    const first = startCli(project.root, ['test:server'], ENV)
    await first.printed('preview ready')
    const second = startCli(project.root, ['test:server'], ENV)
    await second.printed('preview ready')
    expect(second.output()).toContain('сборка актуальна')

    /* Without a timer that keeps the process alive, Bun would exit here on its own. */
    expect(await Promise.race([second.exited, delay(700, 'держится')])).toBe('держится')

    const { code } = await runCli(project.root, ['test:down'], ENV)
    expect(code).toBe(0)
    expect(await first.exited).toBe(0)
    await second.exited
    await expect(fetch(`http://127.0.0.1:${project.port}/`)).rejects.toThrow()
  })

  it('сервер погашен раньше процесса, который его держит, — это остановка, а не сбой', async () => {
    const project = await createProject()
    const holder = startCli(project.root, ['test:server'], ENV)
    await holder.printed('preview ready')
    const children = await Bun.file(`/proc/${holder.pid}/task/${holder.pid}/children`).text()
    process.kill(Number(children.trim()), 'SIGTERM')
    expect(await holder.exited).toBe(0)
  })

  it('исходники изменились, а сервер прежней сборки жив — отказ, а не пересборка под работающим сервером', async () => {
    const project = await createProject()
    await startCli(project.root, ['test:server'], ENV).printed('preview ready')
    const build = project.readJson('.output/build-env.json')
    project.write('server/api/items.get.ts', 'export default () => [1]\n')

    const { code, output } = await runCli(project.root, ['test:server'], ENV)

    expect(code).toBe(1)
    expect(output).toContain('сначала bun run test:down')
    expect(project.readJson('.output/build-env.json')).toEqual(build)
  })

  it('test:down гасит серверы только своего чекаута', async () => {
    const [own, other] = [await createProject(), await createProject()]
    await startCli(own.root, ['test:server'], ENV).printed('preview ready')
    await startCli(other.root, ['test:server'], ENV).printed('preview ready')

    await runCli(own.root, ['test:down'], ENV)

    expect((await serverEnv(other)).PORT).toBe(String(other.port))
    await expect(serverEnv(own)).rejects.toThrow()
  })

  it('на порту чужой сервер — отказ с тем, что делать', async () => {
    const project = await createProject()
    const stranger = Bun.serve({ port: project.port, hostname: '127.0.0.1', fetch: () => new Response('<html>') })
    const { code, output } = await runCli(project.root, ['test:server'], ENV)
    await stranger.stop(true)

    expect(code).toBe(1)
    expect(output).toContain(`Порт ${project.port} занят чужим процессом: pid ${process.pid}, `)
  })

  it('сервер упал на старте — команда кончается его кодом, а не ждёт готовности', async () => {
    const project = await createProject("env: () => ({ CRASH: '1' }),")
    const { code, output } = await runCli(project.root, ['test:server'], ENV)
    expect(code).toBe(7)
    expect(output).toContain('сервер завершился сам: код 7')
  })

  it('упавшая сборка не считается готовой при следующем запуске', async () => {
    const project = await createProject()
    await startCli(project.root, ['test:server'], ENV).printed('preview ready')
    await runCli(project.root, ['test:down'], ENV)
    project.write('.env.test', 'BREAK_BUILD=1\n')

    const failed = await runCli(project.root, ['test:server'], ENV)
    const again = await runCli(project.root, ['test:server'], ENV)

    expect(failed.output).toContain('nuxt build упал с кодом 3')
    expect(again.output).toContain('nuxt build упал с кодом 3')
    expect([failed.code, again.code]).toEqual([1, 1])
  })

  it('без .env.test сборка не начинается: в неё запеклись бы настоящие секреты', async () => {
    const project = await createProject()
    rmSync(join(project.root, '.env.test'))
    const { code, output } = await runCli(project.root, ['test:server'], ENV)
    expect(code).toBe(1)
    expect(output).toContain('Нет .env.test')
    expect(existsSync(join(project.root, '.output'))).toBe(false)
  })

  it('нет описания стенда — команда говорит, где его ждёт', async () => {
    const project = await createProject()
    const missing = await runCli(project.root, ['test:server', 'test/other.ts'], ENV)
    project.write('test/other.ts', 'export const stack = 1\n')
    const empty = await runCli(project.root, ['test:server', 'test/other.ts'], ENV)
    expect(missing.output).toContain('Нет test/other.ts: опишите в нём стенд')
    expect(empty.output).toContain('test/other.ts: нет default-экспорта с defineTestStack')
    expect([missing.code, empty.code]).toEqual([1, 1])
  })
})
