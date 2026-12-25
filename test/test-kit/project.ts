import { mkdir, symlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { installFixture } from '../sentry/helpers/app.ts'

const REPO = join(import.meta.dir, '../..')

/** A consumer project outside the repository: the package is in node_modules, `own` is the dependencies the project declared itself. */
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

/** A child process of the project, as from its terminal: `JEST_WORKER_ID` from `bun test --parallel` would crash Playwright. */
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

interface Suite {
  suites?: Suite[]
  specs?: {
    title: string
    tests: {
      projectName: string
      annotations: { description?: string }[]
      results: { status: string; errors: { message: string }[]; stdout: { text: string }[] }[]
    }[]
  }[]
}

export interface Outcome {
  title: string
  /** Playwright project. */
  project: string
  status: string
  errors: string
  /** What the test printed and how it explained the skip. */
  notes: string
}

function outcomesOf(suite: Suite): Outcome[] {
  const own = (suite.specs ?? []).flatMap(({ title, tests }) =>
    tests.map(({ projectName, annotations, results: [result] }) => ({
      title,
      project: projectName,
      status: result?.status ?? 'none',
      errors: result?.errors.map(({ message }) => message).join('\n') ?? '',
      notes: [
        ...annotations.map(({ description }) => description),
        ...(result?.stdout ?? []).map(({ text }) => text),
      ].join('\n'),
    })),
  )
  return [...own, ...(suite.suites ?? []).flatMap(outcomesOf)]
}

export interface PlaywrightRun {
  code: number
  tests: Outcome[]
  /** What happened outside the tests. */
  errors: string
}

/** The project's real `playwright test`. The config writes the report to `report.json`. */
export async function runPlaywright(
  cwd: string,
  files: string[],
  env: Record<string, string> = {},
): Promise<PlaywrightRun> {
  const { code, output } = await run(
    cwd,
    ['bun', '--bun', 'node_modules/@playwright/test/cli.js', 'test', ...files.map((file) => `e2e/${file}.e2e.ts`)],
    env,
  )
  return { code, ...(await readReport(cwd, output)) }
}

/** The report of a run that the test itself started. */
export async function readReport(cwd: string, output: string): Promise<Omit<PlaywrightRun, 'code'>> {
  const report: Suite & { errors: { message: string }[] } = await Bun.file(join(cwd, 'report.json'))
    .json()
    .catch(() => {
      throw new Error(`Playwright не дал отчёта:\n${output}`)
    })
  return { tests: outcomesOf(report), errors: report.errors.map(({ message }) => message).join('\n') }
}
