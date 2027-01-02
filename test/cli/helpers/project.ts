import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { type Running, startCli } from '../../stack/helpers/process.ts'

const REPO = join(import.meta.dirname, '../../..')

/* Stands in for Nuxt: cleans `.nuxt`, like the real one, unless the dev server holds it, and writes it anew.
   The real one is in prepare-nuxt.test.ts. */
const FAKE_NUXT = `#!/usr/bin/env bun
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
mkdirSync('.tmp', { recursive: true })
appendFileSync('.tmp/prepares', 'раз\\n')
if (!existsSync('.tmp/dev')) rmSync('.nuxt', { recursive: true, force: true })
mkdirSync('.nuxt/types', { recursive: true })
if (existsSync('.tmp/broken')) process.exit(3)
while (existsSync('.tmp/hold')) await Bun.sleep(10)
await Bun.sleep(100)
const from = existsSync('.tmp/import') ? readFileSync('.tmp/import', 'utf8') : '../../app/utils/price'
writeFileSync('.nuxt/types/imports.d.ts', \`declare global { const usePrice: typeof import('\${from}').usePrice }\\n\`)
writeFileSync('.nuxt/ready', '')
`

export interface CheckResult {
  outcome: string
  commit: string
  dirty: boolean
  missing: string[]
  notRun: string[]
  elsewhere: string[]
  steps: {
    step: string
    code: number
    seconds: number
    passed?: number
    failed?: number
    skipped?: number
    skips?: string[]
    fails?: string[]
    flaky?: string[]
  }[]
  firstScreen?: Record<string, { js: number; css: number; font: number; steps: number }>
}

export interface Project {
  root: string
  write: (file: string, text: string) => void
  remove: (file: string) => void
  read: (file: string) => string
  git: (...args: string[]) => string
  /** Everything in the project, in one commit. */
  commit: () => void
  /** How many times `.nuxt` was prepared. */
  prepares: () => number
  result: () => CheckResult
}

export interface Finished {
  code: number | null
  output: string
  /** The last line of the output: both a human and a program trust it. */
  last: string
}

export interface ProjectOptions {
  scripts?: Record<string, string>
  /** `nuxt-stack.check` in `package.json`. */
  own?: string[]
  files?: Record<string, string>
}

const projects: string[] = []

export function removeProjects(): void {
  for (const root of projects.splice(0)) rmSync(root, { recursive: true, force: true })
}

export function createProject({ scripts = {}, own, files = {} }: ProjectOptions = {}): Project {
  const root = mkdtempSync(join(tmpdir(), 'check-'))
  projects.push(root)
  const at = (file: string): string => join(root, file)
  const project: Project = {
    root,
    write(file, text) {
      mkdirSync(dirname(at(file)), { recursive: true })
      writeFileSync(at(file), text)
    },
    remove: (file) => rmSync(at(file), { recursive: true }),
    read: (file) => readFileSync(at(file), 'utf8'),
    git(...args) {
      const author = ['-c', 'user.name=test', '-c', 'user.email=test@example.com']
      const { status, stdout, stderr } = spawnSync('git', [...author, ...args], { cwd: root, encoding: 'utf8' })
      if (status !== 0) throw new Error(`git ${args.join(' ')}: ${stderr}`)
      return stdout.trim()
    },
    commit() {
      project.git('add', '-A')
      project.git('commit', '-qm', 'всё')
    },
    prepares: () => (existsSync(at('.tmp/prepares')) ? project.read('.tmp/prepares').trim().split('\n').length : 0),
    result: () => JSON.parse(project.read('.tmp/check/result.json')),
  }
  project.write('.gitignore', '.nuxt\n.tmp\nnode_modules\n')
  const manifest = { name: 'my-app', type: 'module', scripts, ...(own && { 'nuxt-stack': { check: own } }) }
  project.write('package.json', JSON.stringify(manifest))
  for (const [file, text] of Object.entries(files)) project.write(file, text)
  project.write('node_modules/.bin/nuxt', FAKE_NUXT)
  chmodSync(at('node_modules/.bin/nuxt'), 0o755)
  symlinkSync(join(REPO, 'src/cli/index.ts'), at('node_modules/.bin/nuxt-stack'))
  symlinkSync(join(REPO, 'node_modules/@playwright/test/cli.js'), at('node_modules/.bin/playwright'))
  mkdirSync(at('node_modules/@playwright'))
  symlinkSync(join(REPO, 'node_modules/@playwright/test'), at('node_modules/@playwright/test'))
  project.git('init', '-q')
  project.commit()
  return project
}

/** `nuxt-stack <command>` in the project. This suite itself may be run from a lane snapshot: its mark is not the test project's own. */
export function start({ root }: Project, args: string[], env: Record<string, string | undefined> = {}): Running {
  return startCli(root, args, { LANE_SOURCE_COMMIT: undefined, ...env })
}

export async function run(
  project: Project,
  args: string[],
  env?: Record<string, string | undefined>,
): Promise<Finished> {
  const running = start(project, args, env)
  const code = await running.exited
  const output = running.output()
  return { code, output, last: output.trimEnd().split('\n').at(-1) ?? '' }
}
