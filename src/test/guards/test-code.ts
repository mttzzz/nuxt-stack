import { expandScripts as expand } from '../../cli/check-steps.ts'
import { at, type Checkout, list, record, textAt } from './checkout.ts'
import { defineGuard } from './guard.ts'
import { findCalls } from './source.ts'

/* What precedes a check's promise when it is used: it is awaited, returned, passed on or assigned. */
const CONSUMED_AFTER = /(?:\b(?:await|return|yield)|=>|[([,=:?&|])$/u

/**
 * `expect(…).rejects` and `.resolves` without `await`. Such a check completes after the test is over: the test
 * is green no matter what happens. Type-aware lint catches it, but a project may exclude a directory with a
 * reason.
 */
export const floatingExpectsGuard = defineGuard('Проверки промисов', (project) => ({
  'expect(…).rejects и .resolves дождались'() {
    const files = project.files('test/**/*.ts')
    if (files.length === 0) return ['test/: не найдено ни одного .ts — гард запущен не в корне проекта']
    return files.flatMap((file) => {
      const source = project.source(file)
      return findCalls(source, /\bexpect\(/gu)
        .filter(({ close }) =>
          /^\)\s*\.\s*(?:not\s*\.\s*)?(?:rejects|resolves)\b/u.test(source.bare.slice(close, close + 80)),
        )
        .filter(({ start }) => !CONSUMED_AFTER.test(source.bare.slice(0, start).trimEnd()))
        .map(({ line }) => `${file}:${line}: await expect(…)`)
    })
  },
}))

/* A test that reads project files or loads a module by a computed path is not visible in the import graph. */
const READS_PROJECT = /\bprocess\.cwd\(\)|\bimport\.meta\.(?:dir|dirname|url|path)\b/u
const READS_FILES = /\b(?:readFileSync|readdirSync|globSync)\(|\bBun\.(?:file|Glob)\(/u
const COMPUTED_IMPORT = /\bimport\(`/u

function isInvisibleToChanged(project: Checkout, file: string): boolean {
  const { bare } = project.source(file)
  return (
    /\bstackGuards\(/u.test(bare) || COMPUTED_IMPORT.test(bare) || (READS_PROJECT.test(bare) && READS_FILES.test(bare))
  )
}

interface TestRun {
  /** Paths the command runs: `./test/unit` → `test/unit`. */
  paths: string[]
  onlyChanged: boolean
}

/** The command with the script text in place of `bun run <name>`, and everything it runs in place of `nuxt-stack check`. */
export function expandScripts(project: Checkout, command: string): string {
  const manifest = project.json('package.json')
  return expand(command, record(at(manifest, 'scripts')), list(at(manifest, 'nuxt-stack.check')).map(String))
}

/** pre-push commands that have no lefthook conditions; package.json scripts are expanded. */
export function prePushCommands(project: Checkout): string[] {
  return list(at(project.yaml('lefthook.yml'), 'pre-push.jobs'))
    .filter((job) => ['skip', 'only', 'glob'].every((key) => at(job, key) === undefined))
    .map((job) => expandScripts(project, textAt(job, 'run')))
}

function prePushRuns(project: Checkout): TestRun[] {
  return prePushCommands(project)
    .flatMap((command) => command.split(/&&|\|\||;/u))
    .filter((command) => /\bbun test\b/u.test(command))
    .map((command) => ({
      paths: [...command.matchAll(/(?<=\s)\.\/(?<path>test\/[^\s'"]+)/gu)].map((match) => match.groups?.path ?? ''),
      onlyChanged: command.includes('--changed'),
    }))
}

const isUnder = (file: string, path: string): boolean => file === path || file.startsWith(`${path}/`)

/**
 * `bun test --changed` selects tests by the import graph. A guard that reads files through fs does not end up
 * in that selection: a change to exactly what it guards would pass the push green. So such tests run in
 * pre-push as a separate command, without `--changed`.
 */
export const prePushGuard = defineGuard('Тесты в pre-push', (project) => ({
  'пути команд существуют'() {
    const paths = new Set(prePushRuns(project).flatMap((run) => run.paths))
    if (paths.size === 0) return ['lefthook.yml: в pre-push нет ни одного bun test с путём ./test/…']
    return [...paths]
      .filter((path) => !project.exists(path))
      .map((path) => `lefthook.yml или package.json: ${path} — такого пути нет`)
  },
  'тесты, которых не видит --changed, идут отдельной командой'() {
    const runs = prePushRuns(project)
    const always = runs.filter((run) => !run.onlyChanged).flatMap((run) => run.paths)
    return runs
      .filter((run) => run.onlyChanged)
      .flatMap((run) => run.paths)
      .flatMap((path) => project.files('test/**/*.test.ts').filter((file) => isUnder(file, path)))
      .filter((file) => !always.some((path) => isUnder(file, path)) && isInvisibleToChanged(project, file))
      .map((file) => `${file}: читает файлы проекта — добавьте в команду pre-push без --changed`)
  },
  'команда без --changed не ждёт правок в отдельных каталогах'() {
    /* `git diff --quiet … -- deploy lanes || bun test …`: on a server change such a step skips the guards that read it. */
    const condition = /\bgit diff --quiet\b[^|;&]* -- (?<paths>[^|;&]+)\|\|\s*bun test\b/gu
    return prePushCommands(project)
      .flatMap((command) => Array.from(command.matchAll(condition)))
      .map((match) => match.groups?.paths?.trim() ?? '')
      .filter((paths) => !paths.split(/\s+/u).includes('.'))
      .map((paths) => `package.json: bun test идёт только на правку «${paths}» — нужно -- . ':(exclude)docs'`)
  },
}))
