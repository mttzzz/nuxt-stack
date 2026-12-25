import type { Checkout } from './checkout.ts'
import { defineGuard, type Exceptions, staleExceptions } from './guard.ts'
import { resolveSpecifier, runtimeImports, walkImports } from './imports.ts'
import { specifiersOf } from './source.ts'

const MODULES = 'server/modules'
const DB_CLIENT = 'server/db/client.ts'
const MODULE_PATH = /^server\/modules\/(?<module>[^/]+)(?:\/(?<inside>.*))?$/u
/* A module's mirror in any test set: the internals of its own module are open to it. */
const MODULE_TEST = /^test\/[^/]+\/server\/modules\/(?<module>[^/]+)\//u

/* Nitro itself calls these, and they use the modules: the file's location already says it is above the modules. */
const ENTRY_POINT = /^server\/(?:api|routes|plugins|middleware|tasks)\//u

/** The platform is everything below the modules: `shared/` and the rest of `server/`. */
function isPlatform(file: string): boolean {
  return /^(?:server|shared)\//u.test(file) && !MODULE_PATH.test(file) && !ENTRY_POINT.test(file)
}

type Matrix = Readonly<Record<string, readonly string[]>>

interface Import {
  file: string
  specifier: string
  /** Path from the project root, as in the import, more often without an extension. */
  target: string
}

interface Edge extends Import {
  /** The module the file belongs to; `undefined` for other code. */
  owner: string | undefined
  module: string
  /** What is imported inside the module; empty means the entry point itself. */
  inside: string
}

/** Imports of some project files by others: type, dynamic and mock ones too. */
function projectImports(project: Checkout): Import[] {
  return project.codeFiles().flatMap((file) =>
    specifiersOf(project.source(file)).flatMap((specifier) => {
      const target = resolveSpecifier(file, specifier)
      return target === undefined ? [] : [{ file, specifier, target }]
    }),
  )
}

/** Those of them that lead into another module. */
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

/** The first cycle in the graph: a path that closes back on its start. */
function findCycle(graph: Matrix, path: readonly string[] = []): string[] | undefined {
  const nodes = path.length === 0 ? Object.keys(graph) : (graph[path.at(-1) ?? ''] ?? [])
  for (const node of nodes) {
    if (path.includes(node)) return [...path.slice(path.indexOf(node)), node]
    const cycle = findCycle(graph, [...path, node])
    if (cycle !== undefined) return cycle
  }
  return undefined
}

/* These do not work without a server; `#…` are virtual build modules: project aliases (`#shared/…`) never end up among the packages. */
const SERVER_PACKAGE = /^(?:#|(?:nitro|nitropack|nuxt|@nuxt|h3|better-auth|@better-auth)(?:\/|$))/u

/** What of the server runtime gets loaded along with the file. */
function serverDependencies(project: Checkout, file: string): string[] {
  const { files, packages } = walkImports(project, file)
  const found = [...packages]
    .filter(([specifier]) => SERVER_PACKAGE.test(specifier))
    .map(([specifier, importer]) => `${specifier} (через ${importer})`)
  if (files.has(DB_CLIENT)) found.push(`${DB_CLIENT} — подключение к БД передавайте аргументом`)
  return found
}

export interface ServerModulesOptions {
  /** Module → modules it is allowed to import. The keys are exactly the `server/modules` directories. */
  allowed: Matrix
  /** Arrows beyond `allowed` that only types travel along: `{ orders: ['files'] }`. */
  typesOnly?: Matrix
  /** Public entry points beyond `index.ts` and what they are for: `{ identity: { 'registry.ts': 'реестр для консольных команд' } }`. */
  entries?: Readonly<Record<string, Exceptions>>
  /**
   * Platform files that assemble modules and therefore sit above them, and the reason:
   * `{ 'server/utils/auth.ts': 'вход собирают из модуля и
   * писем' }`. Only those that are also above the modules may import them. Nitro routes, plugins,
   * middleware and tasks belong there by their location: they are not listed here.
   */
  above?: Exceptions
  /** Files allowed to import in breach of these rules, and the reason. */
  except?: Exceptions
}

/**
 * Server modules: `server/modules/<module>/` with a public entry point `index.ts`. Outside code imports only the entry point, and arrows
 * between modules come only from the matrix. Lint does not enforce this: it checks the import text and sees neither a relative path into a
 * neighbouring module, nor `typeof import(…)`, nor tests.
 *
 * Layers from bottom to top: platform, modules, those that assemble them. Imports only go down, otherwise modules close into a cycle that
 * the matrix does not see. Direct imports are enough for this: the platform does not look up, so a module cannot get to the top by going
 * around through it either.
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
    /* Including the files from `above`: they are allowed to go up, but only while they actually do go there. */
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
        /* Logic or `export *` in an entry point would execute for everyone who needs just one function. */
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
        /* Console commands and bundles outside Nitro use it: a DB client or Better Auth would crash them on startup. */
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
  /** Routes with their own logic (gluing several modules or the platform together), and the reason. */
  glue?: Exceptions
  /** Routes that have not moved into modules yet: the list only shrinks. */
  pending?: readonly string[]
}

/** A route is a one-line re-export from the owning module: the path is Nitro's job, the logic is the module's and its boundaries'. */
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
 * Server data in the app lives in TanStack Query only. A second cache beside it (`useFetch`, a pinia store) sees neither invalidations after
 * mutations nor the shared retry rules. `except`: a file or `pinia`, and the reason.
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
