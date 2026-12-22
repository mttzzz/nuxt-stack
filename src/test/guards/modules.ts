import type { Checkout } from './checkout.ts'
import { defineGuard, type Exceptions, staleExceptions } from './guard.ts'
import { resolveSpecifier, runtimeImports, walkImports } from './imports.ts'
import { specifiersOf } from './source.ts'

const MODULES = 'server/modules'
const DB_CLIENT = 'server/db/client.ts'
const MODULE_PATH = /^server\/modules\/(?<module>[^/]+)(?:\/(?<inside>.*))?$/u
/* Зеркало модуля в любом наборе тестов: ему открыты внутренности своего модуля. */
const MODULE_TEST = /^test\/[^/]+\/server\/modules\/(?<module>[^/]+)\//u

/* Их зовёт сам Nitro, а модули берут они: место файла уже говорит, что он над модулями. */
const ENTRY_POINT = /^server\/(?:api|routes|plugins|middleware|tasks)\//u

/** Платформа — всё, что ниже модулей: `shared/` и остальной `server/`. */
function isPlatform(file: string): boolean {
  return /^(?:server|shared)\//u.test(file) && !MODULE_PATH.test(file) && !ENTRY_POINT.test(file)
}

type Matrix = Readonly<Record<string, readonly string[]>>

interface Import {
  file: string
  specifier: string
  /** Путь от корня проекта — как в импорте, чаще без расширения. */
  target: string
}

interface Edge extends Import {
  /** Модуль, которому принадлежит файл; у остального кода — `undefined`. */
  owner: string | undefined
  module: string
  /** Что импортируют внутри модуля; пусто — сам вход. */
  inside: string
}

/** Импорты одних файлов проекта другими: типовые, динамические и моки — тоже. */
function projectImports(project: Checkout): Import[] {
  return project.codeFiles().flatMap((file) =>
    specifiersOf(project.source(file)).flatMap((specifier) => {
      const target = resolveSpecifier(file, specifier)
      return target === undefined ? [] : [{ file, specifier, target }]
    }),
  )
}

/** Те из них, что ведут в чужой модуль. */
function moduleEdges(project: Checkout): Edge[] {
  return projectImports(project).flatMap((edge) => {
    const owner = (MODULE_PATH.exec(edge.file) ?? MODULE_TEST.exec(edge.file))?.groups?.module
    const target = MODULE_PATH.exec(edge.target)?.groups
    if (target?.module === undefined || target.module === owner) return []
    const inside = (target.inside ?? '').replace(/\.ts$/u, '').replace(/^index$/u, '')
    return [{ ...edge, owner, module: target.module, inside }]
  })
}

const filesOf = (imports: readonly Import[]): string[] => imports.map(({ file }) => file)

const withoutExtension = (path: string): string => path.replace(/(?:\.d)?\.ts$/u, '').replace(/\/index$/u, '')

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

/* Без сервера не работают; `#…` — виртуальные модули сборки: алиасы проекта (`#shared/…`) до пакетов не доходят. */
const SERVER_PACKAGE = /^(?:#|(?:nitro|nitropack|nuxt|@nuxt|h3|better-auth|@better-auth)(?:\/|$))/u

/** Что из серверного рантайма загрузится вместе с файлом. */
function serverDependencies(project: Checkout, file: string): string[] {
  const { files, packages } = walkImports(project, file)
  const found = [...packages]
    .filter(([specifier]) => SERVER_PACKAGE.test(specifier))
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
  /**
   * Файлы платформы, которые собирают модули и поэтому стоят над ними, и причина: `{ 'server/utils/auth.ts': 'вход собирают из модуля и
   * писем' }`. Импортировать их вправе только те, кто тоже над модулями. Маршруты, плагины, middleware и задачи Nitro там по месту: сюда их
   * не пишут.
   */
  above?: Exceptions
  /** Файлы, которым можно импортировать мимо этих правил, и причина. */
  except?: Exceptions
}

/**
 * Модули сервера: `server/modules/<модуль>/` с публичным входом `index.ts`. Снаружи импортируют только вход, а стрелки между модулями —
 * только из матрицы. Линт этого не держит: он сверяет текст импорта и не видит ни относительный путь в соседний модуль, ни
 * `typeof import(…)`, ни тесты.
 *
 * Слои снизу вверх: платформа, модули, те, кто их собирает. Импорт ведёт только вниз, иначе модули замыкаются в цикл, которого матрица не
 * видит. Прямых импортов для этого хватает: платформа вверх не смотрит, поэтому и в обход через неё модуль наверх не попадёт.
 */
export const serverModulesGuard = defineGuard(
  'Модули сервера',
  (project, { allowed, typesOnly = {}, entries = {}, above = {}, except = {} }: ServerModulesOptions) => {
    const extraEntries = Object.entries(entries).flatMap(([module, names]) =>
      Object.keys(names).map((name) => `${MODULES}/${module}/${name}`),
    )
    const listedAbove = new Set(Object.keys(above).map(withoutExtension))

    const isPublic = ({ module, inside }: Edge): boolean =>
      inside === '' || Object.keys(entries[module] ?? {}).some((entry) => entry.replace(/\.ts$/u, '') === inside)
    const isAbove = ({ target }: Import): boolean =>
      ENTRY_POINT.test(target) || listedAbove.has(withoutExtension(target))

    const boundaryBreaks = (): Edge[] => moduleEdges(project).filter((edge) => !isPublic(edge))
    const matrixBreaks = (): Edge[] =>
      moduleEdges(project).filter(({ file, specifier, owner, module }) => {
        if (owner === undefined || !file.startsWith(`${MODULES}/`) || allowed[owner]?.includes(module)) return false
        return !typesOnly[owner]?.includes(module) || runtimeImports(project, file).includes(specifier)
      })
    const moduleClimbs = (): Import[] =>
      projectImports(project).filter((edge) => MODULE_PATH.test(edge.file) && isAbove(edge))
    /* Вместе с файлами из `above`: им вверх можно, но только пока они туда и правда ходят. */
    const platformClimbs = (): Import[] =>
      projectImports(project).filter(
        (edge) => isPlatform(edge.file) && (MODULE_PATH.test(edge.target) || isAbove(edge)),
      )
    const platformBreaks = (): Import[] => platformClimbs().filter(({ file }) => !(file in above))

    function report<Break extends Import>(breaks: readonly Break[], advise: (found: Break) => string): string[] {
      return breaks
        .filter(({ file }) => !(file in except))
        .map((found) => `${found.file}: «${found.specifier}» — ${advise(found)}`)
    }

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
      'модуль берёт только модули из матрицы': () =>
        report(matrixBreaks(), ({ owner = '', module }) => {
          const isTypesOnly = typesOnly[owner]?.includes(module)
          return `${owner} → ${module}: ${isTypesOnly ? 'только import type' : 'такой стрелки в матрице нет'}`
        }),
      'чужой модуль импортируют только через вход': () =>
        report(
          boundaryBreaks(),
          ({ module }) => `внутренности модуля ${module}, снаружи доступен ~~/${MODULES}/${module}`,
        ),
      'модуль не импортирует то, что над ним': () =>
        report(moduleClimbs(), () => 'стоит над модулями: примите нужное аргументом или опустите в server/utils'),
      'платформа не импортирует модули и то, что над ними': () =>
        report(
          platformBreaks(),
          () =>
            'стоит выше платформы: опустите нужное в server/utils или shared, а если файл собирает модули — назовите его в above',
        ),
      'вход только называет, что модуль отдаёт'() {
        /* Логика или `export *` во входе исполнялись бы у каждого, кому нужна одна функция. */
        const indexes = Object.keys(allowed).map((name) => `${MODULES}/${name}/index.ts`)
        return [...indexes, ...extraEntries].flatMap((file) => {
          const { code } = project.source(file)
          const reexports = /\bexport\s+(?:type\s+)?\{[^{}]*\}\s*from\s*["']\.\/[^"'\n]+["'];?/gu
          const rest = code.replaceAll(reexports, '').trim()
          if (rest !== '') return [`${file}: кроме export { … } from './…' в нём есть «${rest.slice(0, 60)}»`]
          return code.trim() === '' ? [`${file}: ничего не отдаёт`] : []
        })
      },
      'дополнительный вход не тянет за собой сервер'() {
        /* Его берут консольные команды и бандлы вне Nitro: клиент БД или Better Auth уронил бы их на старте. */
        return extraEntries.flatMap((file) =>
          serverDependencies(project, file).map((found) => `${file}: тянет ${found}`),
        )
      },
      'исключения ещё нужны'() {
        const breaks = [...matrixBreaks(), ...boundaryBreaks(), ...moduleClimbs(), ...platformBreaks()]
        return [...staleExceptions(above, filesOf(platformClimbs())), ...staleExceptions(except, filesOf(breaks))]
      },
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
