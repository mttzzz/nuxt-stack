import { at, type Checkout, list, record, textAt } from './checkout.ts'
import { defineGuard } from './guard.ts'
import { findCalls } from './source.ts'

/* После чего промис проверки попадает в дело: его ждут, возвращают, передают или присваивают. */
const CONSUMED_AFTER = /(?:\b(?:await|return|yield)|=>|[([,=:?&|])$/u

/**
 * `expect(…).rejects` и `.resolves` без `await`. Такая проверка завершается уже после теста: он зелёный, что бы ни случилось. Линт с типами
 * её ловит, но проект может исключить каталог с причиной.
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

/* Тест, который читает файлы проекта или грузит модуль по вычисленному пути, в графе импортов не виден. */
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
  /** Пути, которые прогоняет команда: `./test/unit` → `test/unit`. */
  paths: string[]
  onlyChanged: boolean
}

/** Команды pre-push, у которых нет условий lefthook; скрипты package.json раскрыты. */
/** Команда, где вместо `bun run <имя>` стоит текст скрипта. */
export function expandScripts(project: Checkout, command: string): string {
  const scripts = record(at(project.json('package.json'), 'scripts'))
  const expand = (text: string, depth = 0): string =>
    depth > 5
      ? text
      : text.replaceAll(/\bbun (?:--bun )?run (?<name>[\w:.-]+)/gu, (whole, name: string) =>
          name in scripts ? expand(String(scripts[name]), depth + 1) : whole,
        )
  return expand(command)
}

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
 * `bun test --changed` выбирает тесты по графу импортов. Гард, который читает файлы через fs, туда не попадает: правка ровно того, что он
 * стережёт, прошла бы push зелёной. Поэтому такие тесты идут в pre-push отдельной командой, без `--changed`.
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
    /* `git diff --quiet … -- deploy lanes || bun test …`: на правке сервера такой шаг пропустит гарды, которые его читают. */
    const condition = /\bgit diff --quiet\b[^|;&]* -- (?<paths>[^|;&]+)\|\|\s*bun test\b/gu
    return prePushCommands(project)
      .flatMap((command) => Array.from(command.matchAll(condition)))
      .map((match) => match.groups?.paths?.trim() ?? '')
      .filter((paths) => !paths.split(/\s+/u).includes('.'))
      .map((paths) => `package.json: bun test идёт только на правку «${paths}» — нужно -- . ':(exclude)docs'`)
  },
}))
