/* Кандидат в выпуск на проектах, которые пакетом пользуются: `bun scripts/consumers.ts <коммит> <каталог проекта>…`. Каждый берётся с основной
   ветки во временную копию, кандидат кладётся в её node_modules, и проект проверяет себя сам. Красная проверка повторяется с прежней версией:
   сломанное до нас — не наше. Журналы — `.tmp/consumers/<проект>/`. Интеграционные и браузерные тесты гоняет сам проект. */
import { mkdir, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'

const CHECKS = ['typecheck', 'lint', 'test:unit', 'test:component']
const BRANCH = 'chore/nuxt-stack-candidate'
const PACKAGE = 'node_modules/@mttzzz/nuxt-stack'
const ROOT = join(import.meta.dirname, '..')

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

/** Исходники коммита вместо установленных. Каталог создаётся заново: файлы установленного пакета — ссылки в общий кеш Bun. */
async function install(copy: string, commit: string): Promise<void> {
  const target = (await must(copy, 'readlink', '-f', PACKAGE)).trim()
  await rm(target, { recursive: true, force: true })
  await mkdir(target, { recursive: true })
  await must(
    ROOT,
    'bash',
    '-c',
    'git archive "$1" $(git ls-tree --name-only "$1" src package.json oxlint.json) | tar -x -C "$2"',
    '-',
    commit,
    target,
  )
}

async function check(project: string, commit: string): Promise<string[]> {
  const name = basename(project)
  const logs = join(ROOT, '.tmp/consumers', name)
  await rm(logs, { recursive: true, force: true })
  await must(project, 'git', 'fetch', '-q', 'origin')
  const { scripts }: { scripts: Record<string, string> } = JSON.parse(
    await must(project, 'git', 'show', 'origin/HEAD:package.json'),
  )
  const added = await must(project, 'lane', 'worktree', 'add', BRANCH, '--base', 'origin/HEAD', '--json')
  const { path: copy }: { path: string } = JSON.parse(added.slice(added.indexOf('{'), added.lastIndexOf('}') + 1))
  const verify = async (script: string, attempt: string): Promise<boolean> => {
    const { code, output } = await run(copy, 'lane', 'exec', '--', 'bun', 'run', script)
    await Bun.write(join(logs, `${script.replace(':', '-')}.${attempt}.txt`), output)
    return code === 0
  }
  try {
    await must(copy, 'lane', 'exec', '--', 'bun', 'install', '--frozen-lockfile')
    const installed = join(copy, PACKAGE, 'package.json')
    const { version }: { version: string } = await Bun.file(installed).json()
    await install(copy, commit)
    const red: string[] = []
    for (const script of CHECKS.filter((item) => scripts[item] !== undefined)) {
      // oxlint-disable-next-line no-await-in-loop -- проверки делят одну дорожку
      if (!(await verify(script, 'candidate'))) red.push(script)
    }
    if (red.length === 0) return [`✓ ${name}: ${CHECKS.filter((item) => scripts[item] !== undefined).join(', ')}`]
    await install(copy, `v${version}`)
    const lines: string[] = []
    for (const script of red) {
      // oxlint-disable-next-line no-await-in-loop -- то же
      const wasGreen = await verify(script, `v${version}`)
      lines.push(
        `${wasGreen ? '✗' : '○'} ${name}: ${script} ${wasGreen ? 'сломал кандидат' : `красный и на ${version}`}`,
      )
    }
    return lines
  } finally {
    await must(copy, 'lane', 'worktree', 'rm', copy, '--discard')
  }
}

const [ref = 'HEAD', ...projects] = process.argv.slice(2)
const commit = (await must(ROOT, 'git', 'rev-parse', '--short', ref)).trim()
const print = (line: string) => process.stdout.write(`${line}\n`)
print(`кандидат ${commit}`)
let isBroken = false
for (const project of projects) {
  // oxlint-disable-next-line no-await-in-loop -- по одному: каждому нужны своя дорожка и память
  const lines = await check(project, commit).catch((error: unknown) => [`✗ ${basename(project)}: ${String(error)}`])
  isBroken ||= lines.some((line) => line.startsWith('✗'))
  print(lines.join('\n'))
}
process.exit(isBroken ? 1 : 0)
