import type { Checkout } from './checkout.ts'
import { defineGuard, type Exceptions, staleExceptions } from './guard.ts'
import { resolveSpecifier, runtimeImports, walkImports } from './imports.ts'
import { specifiersOf } from './source.ts'

const MODULES = 'server/modules'
const DB_CLIENT = 'server/db/client.ts'
const MODULE_PATH = /^server\/modules\/(?<module>[^/]+)(?:\/(?<inside>.*))?$/u
/* Зеркало модуля в любом наборе тестов: ему открыты внутренности своего модуля. */
const MODULE_TEST = /^test\/[^/]+\/server\/modules\/(?<module>[^/]+)\//u

type Matrix = Readonly<Record<string, readonly string[]>>

interface Edge {
  file: string
  specifier: string
  /** Модуль, которому принадлежит файл; у остального кода — `undefined`. */
  owner: string | undefined
  module: string
  /** Что импортируют внутри модуля; пусто — сам вход. */
  inside: string
}

/** Все импорты проекта, ведущие в модули: типовые, динамические и моки — тоже. */
function moduleEdges(project: Checkout): Edge[] {
  return project.codeFiles().flatMap((file) => {
    const owner = (MODULE_PATH.exec(file) ?? MODULE_TEST.exec(file))?.groups?.module
    return specifiersOf(project.source(file)).flatMap((specifier) => {
      const target = MODULE_PATH.exec(resolveSpecifier(file, specifier) ?? '')?.groups
      if (target?.module === undefined || target.module === owner) return []
      const inside = (target.inside ?? '').replace(/\.ts$/u, '').replace(/^index$/u, '')
      return [{ file, specifier, owner, module: target.module, inside }]
    })
  })
}

const describeEdge = ({ file, specifier }: Edge): string => `${file}: «${specifier}»`

/** Первый цикл графа — путь, замкнутый на начало. */
function findCycle(graph: Matrix, path: readonly string[] = []): string[] | undefined {
  const nodes = path.length === 0 ? Object.keys(graph) : (graph[path.at(-1) ?? ''] ?? [])
  for (const node of nodes) {
    if (path.includes(node)) return [...path.slice(path.indexOf(node)), node]
    const cycle = findCycle(graph, [...path, node])
    if (cycle !== undefined) return cycle
  }
  return undefined
}

/** Что из серверного рантайма загрузится вместе с файлом. */
function serverDependencies(project: Checkout, file: string): string[] {
  const { files, packages } = walkImports(project, file)
  const found = [...packages]
    .filter(([specifier]) => /^(?:nitro|nuxt|better-auth|h3|#imports|#nitro)(?:\/|$)/u.test(specifier))
    .map(([specifier, importer]) => `${specifier} (через ${importer})`)
  if (files.has(DB_CLIENT)) found.push(`${DB_CLIENT} — подключение к БД передавайте аргументом`)
  return found
}

export interface ServerModulesOptions {
  /** Модуль → модули, которые ему можно импортировать. Ключи — ровно каталоги `server/modules`. */
  allowed: Matrix
  /** Стрелки сверх `allowed`, по которым ходят только типы: `{ orders: ['files'] }`. */
  typesOnly?: Matrix
  /** Публичные входы сверх `index.ts` и зачем они: `{ identity: { 'registry.ts': 'реестр для консольных команд' } }`. */
  entries?: Readonly<Record<string, Exceptions>>
  /** Файлы, которым можно импортировать модули мимо правил, и причина. */
  except?: Exceptions
}

/**
 * Модули сервера: `server/modules/<модуль>/` с публичным входом `index.ts`. Снаружи импортируют только вход, а стрелки между модулями —
 * только из матрицы. Линт этого не держит: он сверяет текст импорта и не видит ни относительный путь в соседний модуль, ни
 * `typeof import(…)`, ни тесты.
 */
export const serverModulesGuard = defineGuard(
  'Модули сервера',
  (project, { allowed, typesOnly = {}, entries = {}, except = {} }: ServerModulesOptions) => {
    const isPublic = ({ module, inside }: Edge): boolean =>
      inside === '' || Object.keys(entries[module] ?? {}).some((entry) => entry.replace(/\.ts$/u, '') === inside)
    const boundaryBreaks = (): Edge[] => moduleEdges(project).filter((edge) => !isPublic(edge))
    const matrixBreaks = (): Edge[] =>
      moduleEdges(project).filter(({ file, specifier, owner, module }) => {
        if (owner === undefined || !file.startsWith(`${MODULES}/`) || allowed[owner]?.includes(module)) return false
        return !typesOnly[owner]?.includes(module) || runtimeImports(project, file).includes(specifier)
      })

    return {
      'каталоги — ровно модули матрицы'() {
        const paths = project.files(`${MODULES}/**/*`).map((file) => MODULE_PATH.exec(file)?.groups ?? {})
        const names = [...new Set(paths.map(({ module = '' }) => module))]
        return [
          ...names
            .filter((name) => !(name in allowed))
            .map((name) => `${MODULES}/${name}: такого модуля нет в матрице allowed`),
          ...Object.keys(allowed)
            .filter((name) => !names.includes(name))
            .map((name) => `allowed: модуля ${name} нет в ${MODULES}`),
        ]
      },
      'матрица без циклов'() {
        const graph = Object.fromEntries(
          Object.entries(allowed).map(([name, modules]) => [name, modules.concat(typesOnly[name] ?? [])]),
        )
        const cycle = findCycle(graph)
        return cycle === undefined ? [] : [`${cycle.join(' → ')}: разорвите цикл — передайте функцию аргументом сверху`]
      },
      'модуль берёт только модули из матрицы'() {
        return matrixBreaks()
          .filter(({ file }) => !(file in except))
          .map((edge) => {
            const isTypesOnly = typesOnly[edge.owner ?? '']?.includes(edge.module)
            return `${describeEdge(edge)} — ${edge.owner} → ${edge.module}: ${isTypesOnly ? 'только import type' : 'такой стрелки в матрице нет'}`
          })
      },
      'чужой модуль импортируют только через вход'() {
        return boundaryBreaks()
          .filter(({ file }) => !(file in except))
          .map(
            (edge) =>
              `${describeEdge(edge)} — внутренности модуля ${edge.module}, снаружи доступен ~~/${MODULES}/${edge.module}`,
          )
      },
      'вход только называет, что модуль отдаёт'() {
        /* Логика или `export *` во входе исполнялись бы у каждого, кому нужна одна функция. */
        return Object.keys(allowed).flatMap((name) => {
          const file = `${MODULES}/${name}/index.ts`
          const { code } = project.source(file)
          const reexports = /\bexport\s+(?:type\s+)?\{[^{}]*\}\s*from\s*["']\.\/[^"'\n]+["'];?/gu
          const rest = code.replaceAll(reexports, '').trim()
          if (rest !== '') return [`${file}: кроме export { … } from './…' в нём есть «${rest.slice(0, 60)}»`]
          return code.trim() === '' ? [`${file}: ничего не отдаёт`] : []
        })
      },
      'дополнительный вход не тянет за собой сервер'() {
        /* Его берут консольные команды и бандлы вне Nitro: клиент БД или Better Auth уронил бы их на старте. */
        return Object.entries(entries)
          .flatMap(([module, names]) => Object.keys(names).map((name) => `${MODULES}/${module}/${name}`))
          .flatMap((file) => serverDependencies(project, file).map((found) => `${file}: тянет ${found}`))
      },
      'модуль не импортирует маршруты и плагины'() {
        return project.files(`${MODULES}/**/*.ts`).flatMap((file) =>
          specifiersOf(project.source(file))
            .filter((specifier) =>
              /^server\/(?:api|routes|plugins|middleware)\//u.test(resolveSpecifier(file, specifier) ?? ''),
            )
            .map((specifier) => `${file}: «${specifier}» — склейка живёт снаружи и сама берёт модули`),
        )
      },
      'исключения ещё нужны': () =>
        staleExceptions(
          except,
          [...matrixBreaks(), ...boundaryBreaks()].map(({ file }) => file),
        ),
    }
  },
)

const REEXPORT = /^export \{ \w+ as default \} from (?<quote>["'])~~\/server\/modules\/[\w-]+\k<quote>;?$/u

export interface RouteShapeOptions {
  /** Маршруты со своей логикой — склейка нескольких модулей или платформы, и причина. */
  glue?: Exceptions
  /** Маршруты, которые в модули ещё не переехали: список только сокращается. */
  pending?: readonly string[]
}

/** Маршрут — одна строка реэкспорта из модуля-владельца: путь — забота Nitro, логика — модуля и его границы. */
export const routeShapeGuard = defineGuard(
  'Маршруты',
  (project, { glue = {}, pending = [] }: RouteShapeOptions = {}) => {
    const isReexport = (file: string): boolean => REEXPORT.test(project.source(file).code.trim())
    const routes = (): string[] => project.files('server/{api,routes}/**/*.ts')
    const allowed = (file: string): boolean => file in glue || pending.includes(file)

    return {
      'каждый маршрут — реэкспорт из модуля'() {
        if (routes().length === 0) return ['server/api, server/routes: маршрутов не найдено']
        return routes()
          .filter((file) => !allowed(file) && !isReexport(file))
          .map(
            (file) => `${file}: export { <ручка> as default } from '~~/server/modules/<модуль>' — или причина в glue`,
          )
      },
      'списки glue и pending не устарели'() {
        return [...Object.keys(glue), ...pending]
          .filter((file) => !project.exists(file) || isReexport(file))
          .map((file) => `${file}: ${project.exists(file) ? 'уже реэкспорт' : 'такого файла нет'} — уберите из списка`)
      },
    }
  },
)

const NUXT_FETCH = /\b(?:useFetch|useLazyFetch|useAsyncData|useLazyAsyncData|createUseFetch|createUseAsyncData)\s*[<(]/u

/**
 * Серверные данные в приложении — только TanStack Query. Второй кеш рядом (`useFetch`, стор pinia) не видит ни инвалидаций после мутаций, ни
 * общих правил повтора. `except` — файл или `pinia` и причина.
 */
export const clientDataGuard = defineGuard(
  'Данные приложения',
  (project, { except = {} }: { except?: Exceptions } = {}) => {
    const violations = (): string[] => {
      const files = project.files('app/**/*.{ts,vue}')
      if (files.length === 0) throw new Error('app/: исходников не найдено')
      const found = files.filter((file) => NUXT_FETCH.test(project.source(file).bare))
      return 'pinia' in project.dependencies() ? [...found, 'pinia'] : found
    }
    return {
      'useFetch, useAsyncData и pinia не используются': () =>
        violations()
          .filter((name) => !(name in except))
          .map((name) => `${name}: данные сервера — через TanStack Query`),
      'исключения ещё нужны': () => staleExceptions(except, violations()),
    }
  },
)
