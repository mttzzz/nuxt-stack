import { mkdir, symlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { installFixture } from '../sentry/helpers/app.ts'

const REPO = join(import.meta.dir, '../..')

/** Проект-потребитель вне репозитория: пакет в node_modules, `own` — зависимости, которые объявил сам проект. */
export async function installProject(fixture: string, own: readonly string[]): Promise<string> {
  const dir = await installFixture({ fixture: join(import.meta.dir, 'fixtures', fixture) })
  await Promise.all(
    own.map(async (name) => {
      const link = join(dir, 'node_modules', name)
      await mkdir(dirname(link), { recursive: true })
      await symlink(join(REPO, 'node_modules', name), link)
    }),
  )
  return dir
}

export interface Run {
  code: number
  output: string
  passed: number
  failed: number
  skipped: number
}

const countOf = (output: string, label: string): number =>
  Number(new RegExp(`^ *(?<count>\\d+) ${label}$`, 'mu').exec(output)?.groups?.count ?? 0)

/** Дочерний процесс проекта, как из его терминала: `JEST_WORKER_ID` от `bun test --parallel` уронил бы Playwright. */
export async function run(cwd: string, command: string[], env: Record<string, string | undefined> = {}): Promise<Run> {
  const child = Bun.spawn(command, {
    cwd,
    env: { ...process.env, JEST_WORKER_ID: undefined, NO_COLOR: '1', ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr, code] = await Promise.all([
    Bun.readableStreamToText(child.stdout),
    Bun.readableStreamToText(child.stderr),
    child.exited,
  ])
  const output = `${stdout}\n${stderr}`
  return {
    code,
    output,
    passed: countOf(output, 'pass'),
    failed: countOf(output, 'fail'),
    skipped: countOf(output, 'skip'),
  }
}
