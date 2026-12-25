import { afterEach } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import postgres from 'postgres'

import { stackAddress } from '../../../src/test/stack/address.ts'
import { processesOf } from '../../../src/test/stack/processes.ts'
import { createFakeProject, type FakeProject, type Limits } from './fake-project.ts'
import { freePort, type Running, startBun, startProgram } from './process.ts'

export const PRELOAD = `import stack from './stack.ts'

await stack.assertReady()
`

/* The run goes on until released, and checks that the server under it has not been replaced. */
const RUN = `import { expect, it } from 'bun:test'
import { existsSync, writeFileSync } from 'node:fs'

import stack from './stack.ts'

const served = async () => (await fetch(stack.host)).headers.get('x-app-build-id')

it('сервер один и тот же до конца прогона', async () => {
  const build = await served()
  writeFileSync('.tmp/running-' + process.env.RUN, build)
  while (!existsSync('.tmp/finish-' + process.env.RUN)) await Bun.sleep(20)
  expect(await served()).toBe(build)
})
`

export interface Run extends Running {
  /** The preload has passed, the tests are running; returns the build they are running on. */
  started: () => Promise<string>
  /** Lets the tests finish and returns the exit code. */
  finish: () => Promise<number | null>
}

/** Waits for an event, not for a length of time. */
export async function until(what: string, isMet: () => boolean | Promise<boolean>, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!(await isMet())) {
    if (Date.now() > deadline) throw new Error(`не дождались: ${what}`)
    await delay(20)
  }
}

export async function isUp({ port }: FakeProject): Promise<boolean> {
  try {
    return (await fetch(`http://127.0.0.1:${port}/`)).ok
  } catch {
    return false
  }
}

/** The source the running server was built from. */
export const servedSource = async ({ port }: FakeProject): Promise<string> =>
  (await fetch(`http://127.0.0.1:${port}/source`)).text()

const commandsOf = ({ root }: FakeProject): string[] => processesOf(root).map(({ argv }) => argv.join(' '))

/** No server, no build, no holder: not a single process is left of the project. */
export async function gone(project: FakeProject, timeoutMs = 8_000): Promise<void> {
  await until('процессы проекта вышли', () => commandsOf(project).length === 0, timeoutMs).catch((error: Error) => {
    throw new Error(`${error.message}, остались:\n${commandsOf(project).join('\n')}`)
  })
}

export const logOf = ({ root }: FakeProject): string => readFileSync(join(root, '.tmp/test-stack/server.log'), 'utf8')

function follow(project: FakeProject, name: string, running: Running): Run {
  const mark = join(project.root, `.tmp/running-${name}`)
  /* The file appears before the build is written in it. */
  const buildOf = (): string => (existsSync(mark) ? readFileSync(mark, 'utf8') : '')
  let isOver = false
  void (async () => {
    await running.exited
    isOver = true
  })()
  return {
    ...running,
    async started() {
      await until(`прогон «${name}» начался`, () => buildOf() !== '' || isOver, 60_000)
      const build = buildOf()
      if (build === '') throw new Error(`прогон «${name}» вышел, не начавшись:\n${running.output()}`)
      return build
    },
    finish() {
      project.write(`.tmp/finish-${name}`, '')
      return running.exited
    },
  }
}

/** The projects of one test file: the file has its own database, and after each test nothing is left of the projects. */
export function useStands(suffix: string) {
  const dbBase = `${process.env.HOSTSTACK_DB_BASE ?? 'nuxt_stack'}_${suffix}`
  /* This is what a developer's environment looks like: real secrets next to the lane's addresses. */
  const env = {
    HOSTSTACK_DB_BASE: dbBase,
    NUXT_SECRET: 'real',
    NUXT_KEPT: 'real',
    API_KEY: 'real',
    POSTGRES_URL: 'dev',
  }
  const projects: FakeProject[] = []

  afterEach(async () => {
    for (const project of projects.splice(0)) {
      while (processesOf(project.root).length > 0) {
        for (const { pid } of processesOf(project.root)) {
          try {
            process.kill(pid, 'SIGKILL')
          } catch {
            /* exited on its own */
          }
        }
        await delay(10)
      }
      project.remove()
    }
    const sql = postgres(stackAddress(0, '').postgresUrlFor('postgres'), { max: 1, onnotice: () => {} })
    await sql.unsafe(`drop database if exists "${dbBase}_w1" with (force)`)
    await sql.end()
  })

  return {
    dbBase,
    env,
    async createProject(stackOptions?: string, limits?: Limits): Promise<FakeProject> {
      const project = createFakeProject(await freePort(), stackOptions, limits)
      project.write('test/preload.ts', PRELOAD)
      project.write('test/run.test.ts', RUN)
      project.write('test/second.test.ts', "import { it } from 'bun:test'\n\nit('второй файл', () => {})\n")
      projects.push(project)
      return project
    },
    /** `bun test` of the project with a preload that waits for the stand; `name` is for releasing runs one by one. */
    startRun(
      project: FakeProject,
      name: string,
      flags: readonly string[] = [],
      files = ['./test/run.test.ts'],
      extraEnv: Record<string, string | undefined> = {},
    ): Run {
      const args = ['test', '--preload', './test/preload.ts', '--timeout', '60000', ...flags, ...files]
      return follow(project, name, startBun(project.root, args, { ...env, RUN: name, ...extraEnv }))
    },
    /** A run by another runner. */
    startRunner(project: FakeProject, name: string, command: string, args: readonly string[]): Run {
      return follow(project, name, startProgram(project.root, command, args, { ...env, RUN: name }))
    },
  }
}
