/* A release candidate on the projects that use the package: `bun scripts/consumers.ts <commit> <project directory>…`. Each one is taken
   from the main branch into a temporary copy, the candidate is put into its node_modules, and the project
   checks itself. A red check is repeated with the previous version: what was broken before us is not ours.
   `<project directory>=https://site` also builds the project and compares it with its site: what a visitor would get another way is red, for
   a version whose changelog lets a robot install it must not do that. Logs: `.tmp/consumers/<project>/`. The project runs its integration and browser tests itself. */
import { mkdir, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'

import type { CompareResult } from '../src/cli/compare.ts'
import { forEachPooled } from '../src/storage/pooled.ts'

const CHECKS = ['typecheck', 'lint', 'lint:vue', 'test:unit', 'test:component']
const BRANCH = 'chore/nuxt-stack-candidate'
const PACKAGE = 'node_modules/@mttzzz/nuxt-stack'
const ROOT = join(import.meta.dirname, '..')
/* The lanes hold back a run that has no room yet. */
const AT_ONCE = 4

interface Result {
  code: number
  output: string
}

async function run(cwd: string, ...command: string[]): Promise<Result> {
  const child = Bun.spawn(command, { cwd, stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([
    Bun.readableStreamToText(child.stdout),
    Bun.readableStreamToText(child.stderr),
    child.exited,
  ])
  return { code, output: stdout + stderr }
}

async function must(cwd: string, ...command: string[]): Promise<string> {
  const { code, output } = await run(cwd, ...command)
  if (code !== 0) throw new Error(`${command.join(' ')}: код ${code}\n${output.slice(-2_000)}`)
  return output
}

/* What the package in the copy was made from. */
const MARK = 'candidate.txt'

/**
 * The sources of a commit instead of the installed ones. Through the lane: `node_modules` lives where the copy does, and that may be another machine. The
 * directory is made anew: the files of an installed package are links into the shared cache of Bun.
 */
async function install(copy: string, commit: string): Promise<void> {
  const archive = '.tmp/nuxt-stack.tar'
  await mkdir(join(copy, '.tmp'), { recursive: true })
  await must(
    ROOT,
    'bash',
    '-c',
    'git archive -o "$2" "$1" $(git ls-tree --name-only "$1" src package.json oxlint.json oxlint.program.json)',
    '-',
    commit,
    join(copy, archive),
  )
  const unpack = `T=$(readlink -f ${PACKAGE}) && rm -rf "$T" && mkdir -p "$T" && tar -x -C "$T" -f ${archive} && echo ${commit} > "$T/${MARK}"`
  await must(copy, 'lane', 'exec', '--with', archive, '--', 'sh', '-c', unpack)
}

/** Green means nothing if the checks have met another version. */
async function assertInstalled(copy: string, commit: string): Promise<void> {
  const output = await must(copy, 'lane', 'exec', '--', 'sh', '-c', `cat ${PACKAGE}/${MARK} || echo none`)
  if (!output.split('\n').includes(commit))
    throw new Error(`the checks did not run on ${commit}: ${output.slice(-300)}`)
}

/* What went red, without timing and color: runs are compared by these lines. */
function errorsOf(output: string): Set<string> {
  const lines = Bun.stripANSI(output).split('\n')
  return new Set(
    lines
      .filter((line) => /^\(fail\)|: error TS\d+|\[Error\//u.test(line))
      .map((line) => line.replace(/ \[[\d.]+m?s\]$/u, '')),
  )
}

/* Files of a build change with nearly every version; these are what a visitor sees or a search engine reads. */
const SEEN = new Set(['status', 'header', 'page', 'file-overwritten'])
/* As a rollout builds: the token is for the marks of Sentry in the files. */
const BUILD_AND_COMPARE =
  'rm -rf .tmp/compare; SENTRY_AUTH_TOKEN=none SENTRY_DEFERRED_UPLOAD_FILE=.tmp/maps.json bun run build && bun run nuxt-stack compare "$1"; cat .tmp/compare/result.json'

async function compared(copy: string, site: string, log: string): Promise<string[]> {
  const { output } = await run(copy, 'lane', 'exec', '--gib', '4', '--', 'sh', '-c', BUILD_AND_COMPARE, '-', site)
  await Bun.write(log, output)
  const json = /^\{\s*"verdict"[^]*^\}/mu.exec(Bun.stripANSI(output))?.[0]
  if (json === undefined) return ['the comparison left no result']
  const { verdict, problem, changes }: CompareResult = JSON.parse(json)
  if (verdict === 'unknown' || verdict === 'unbuilt') return [problem ?? verdict]
  return changes.flatMap(({ kind, text, paths }) => (SEEN.has(kind) ? [`${kind} ${paths.join(', ')}: ${text}`] : []))
}

async function check(project: string, commit: string, site?: string): Promise<string[]> {
  const name = basename(project)
  const logs = join(ROOT, '.tmp/consumers', name)
  await rm(logs, { recursive: true, force: true })
  await must(project, 'git', 'fetch', '-q', 'origin')
  const manifest = await must(project, 'git', 'show', 'origin/HEAD:package.json')
  const { scripts }: { scripts: Record<string, string> } = JSON.parse(manifest)
  const version = /nuxt-stack#(?<version>[\w.]+)/u.exec(manifest)?.groups?.version
  if (version === undefined) throw new Error('no version of the package in package.json')
  const created = await must(project, 'lane', 'worktree', 'add', BRANCH, '--base', 'origin/HEAD', '--json')
  const { path: copy }: { path: string } = JSON.parse(created.slice(created.indexOf('{'), created.lastIndexOf('}') + 1))
  const verify = async (script: string, attempt: string): Promise<{ isGreen: boolean; errors: Set<string> }> => {
    const { code, output } = await run(copy, 'lane', 'exec', '--', 'bun', 'run', script)
    await Bun.write(join(logs, `${script.replace(':', '-')}.${attempt}.txt`), output)
    return { isGreen: code === 0, errors: errorsOf(output) }
  }
  try {
    await must(copy, 'lane', 'exec', '--', 'bun', 'install', '--frozen-lockfile')
    await install(copy, commit)
    const red = new Map<string, Set<string>>()
    for (const script of CHECKS.filter((item) => scripts[item] !== undefined)) {
      const { isGreen, errors } = await verify(script, 'candidate')
      if (!isGreen) red.set(script, errors)
    }
    const seen = site === undefined ? [] : await compared(copy, site, join(logs, 'compare.txt'))
    await assertInstalled(copy, commit)
    const changed = seen.map((line) => `✗ ${name}: a visitor gets another thing: ${line}`)
    if (red.size === 0) {
      const passed = CHECKS.filter((item) => scripts[item] !== undefined)
      if (site !== undefined && seen.length === 0) passed.push('compare')
      return [`✓ ${name}: ${passed.join(', ')}`, ...changed]
    }
    /* The version of the project again, over the candidate. */
    await must(copy, 'lane', 'exec', '--', 'bun', 'install', '--frozen-lockfile', '--force')
    const lines = changed
    for (const [script, errors] of red) {
      const before = await verify(script, version)
      const added = [...errors.difference(before.errors)]
      const isOurs = before.isGreen || added.length > 0
      lines.push(
        `${isOurs ? '✗' : '○'} ${name}: ${script} ${isOurs ? 'сломал кандидат' : `красный и на ${version}`}${added.map((line) => `\n    ${line}`).join('')}`,
      )
    }
    return lines
  } finally {
    await must(copy, 'lane', 'worktree', 'rm', copy, '--discard')
    /* `rm` keeps a branch with no commits of its own if the main branch moved ahead during the check. */
    await run(project, 'git', 'branch', '-D', BRANCH)
  }
}

const [ref = 'HEAD', ...projects] = process.argv.slice(2)
const commit = (await must(ROOT, 'git', 'rev-parse', '--short', ref)).trim()
const print = (line: string) => process.stdout.write(`${line}\n`)
print(`кандидат ${commit}`)
let isBroken = false
await forEachPooled(projects, AT_ONCE, async (argument) => {
  const [project = '', site] = argument.split('=')
  const lines = await check(project, commit, site).catch((error: unknown) => [
    `✗ ${basename(project)}: ${String(error)}`,
  ])
  isBroken ||= lines.some((line) => line.startsWith('✗'))
  print(lines.join('\n'))
})
process.exit(isBroken ? 1 : 0)
