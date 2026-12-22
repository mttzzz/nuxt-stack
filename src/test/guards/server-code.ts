import { spawnSync } from 'node:child_process'

import { at, type Checkout, usesStack } from './checkout.ts'
import { defineGuard, type Exceptions, staleExceptions } from './guard.ts'
import { type Call, findCalls, importsOf, lineOf, type Source, specifiersOf, valueEnd } from './source.ts'

function serverFiles(project: Checkout): string[] {
  const files = project.files('server/**/*.ts')
  if (files.length === 0) throw new Error('server/: не найдено ни одного .ts — гард запущен не в корне проекта')
  return files
}

function callsAny(names: readonly string[], { bare }: Source): boolean {
  return names.some((name) => new RegExp(String.raw`\b${name}\s*[(<]`, 'u').test(bare))
}

const HANDLER_DEFINERS = new Set(['defineEventHandler', 'defineHandler', 'eventHandler'])
const READS_REQUEST = /\.waitUntil\(|\.req\.(?:formData|arrayBuffer|blob|bytes|body)\b/u

/**
 * `defineEventHandler` из `nuxt/server` на каждом запросе, кроме GET и HEAD, подменяет `event.req` прокси-копилкой тела. Через прокси
 * `event.waitUntil` бросает TypeError, и ручка отвечает 500, а большая загрузка оседает в памяти дважды. Подмена живёт до конца запроса,
 * поэтому middleware с такой обёрткой ломает все ручки после себя. Замена — `defineHandler` из `nitro`.
 *
 * `wrappers` — свои обёртки проекта поверх `defineEventHandler`: одноимённая из этого пакета стоит на `defineHandler` из Nitro и под правило
 * не попадает. `bodyReaders` — свои функции, которые сами читают из запроса файл.
 */
export const handlerWrappersGuard = defineGuard(
  'Обёртка обработчиков',
  (
    project,
    {
      wrappers = ['defineProtectedEventHandler'],
      bodyReaders = [],
    }: { wrappers?: readonly string[]; bodyReaders?: readonly string[] } = {},
  ) => {
    const buffersBody = (source: Source): boolean => {
      const origins = new Map(
        importsOf(source).flatMap(({ specifier, names }) => names.map((name) => [name, specifier])),
      )
      return [...HANDLER_DEFINERS, ...wrappers].some((name) => {
        const origin = origins.get(name)
        /* Имя без импорта даёт автоимпорт, а он берёт его из `nuxt/server`: и `defineHandler` тоже. */
        if (origin === undefined) return callsAny([name], source)
        return HANDLER_DEFINERS.has(name) ? origin === 'nuxt/server' : !origin.startsWith('@mttzzz/nuxt-stack/')
      })
    }

    return {
      'глобальный middleware не подменяет запрос'() {
        return project
          .files('server/middleware/**/*.ts')
          .filter((file) => buffersBody(project.source(file)))
          .map((file) => `${file}: обёртка nuxt/server подменит event.req всем ручкам — defineHandler из nitro`)
      },
      'ручка, которая сама принимает файл или зовёт waitUntil, — без копилки тела'() {
        return serverFiles(project)
          .filter((file) => {
            const source = project.source(file)
            return (READS_REQUEST.test(source.bare) || callsAny(bodyReaders, source)) && buffersBody(source)
          })
          .map((file) => `${file}: обработчик на обёртке nuxt/server — defineHandler из nitro`)
      },
    }
  },
)

const RUNTIME_CONFIG = 'server/runtime-config.ts'

/**
 * Сервер на явных импортах. Имя из автоимпорта не видят ни тесты, ни граф зависимостей. `h3` — файлы, которым нужен сам `nitro/h3`
 * (например, класс события в хуке `request`), и причина.
 */
export const serverImportsGuard = defineGuard('Импорты сервера', (project, { h3 = {} }: { h3?: Exceptions } = {}) => {
  const filesImporting = (matches: (specifier: string) => boolean): string[] =>
    serverFiles(project).filter((file) => specifiersOf(project.source(file)).some(matches))

  return {
    async 'автоимпорт Nitro выключен'() {
      const config = await project.nuxtConfig()
      const own = at(config, 'nitro.imports.autoImport')
      /* Без своей настройки автоимпорт выключает сам пакет. */
      const isOff = at(config, 'nitro.imports') === false || own === false || (own === undefined && usesStack(config))
      return isOff
        ? []
        : ['nuxt.config.ts: nitro.imports.autoImport должен быть false — сервер держится на автоимпорте']
    },
    'h3, nitropack и #imports сервер не импортирует'() {
      const banned = filesImporting((specifier) => /^(?:h3|nitropack|#imports)(?:\/|$)/u.test(specifier))
      const h3Users = filesImporting((specifier) => specifier === 'nitro/h3')
      return [
        ...banned.map((file) => `${file}: вместо h3, nitropack и #imports — nuxt/server и nitro`),
        ...h3Users
          .filter((file) => !(file in h3))
          .map((file) => `${file}: nitro/h3 — только там, где у nuxt/server нет нужного; объявите причину в h3`),
        ...staleExceptions(h3, h3Users),
      ]
    },
    'настройки читают через обёртку'() {
      /* `useRuntimeConfig` в bun:test — пустая заглушка; обёртка отдаёт там объект, который тест может менять. */
      if (!project.exists(RUNTIME_CONFIG)) return []
      return serverFiles(project)
        .filter((file) => file !== RUNTIME_CONFIG && /\buseRuntimeConfig\b/u.test(project.source(file).bare))
        .map((file) => `${file}: useRuntimeConfig — только в ${RUNTIME_CONFIG}, остальным — его обёртка`)
    },
    '$fetch приходит из ofetch'() {
      /* Тип глобала есть, поэтому typecheck пропажу импорта не ловит, а в bun:test и в задачах глобала нет. */
      return serverFiles(project)
        .filter((file) => {
          const source = project.source(file)
          if (!/(?<![\w$.])\$fetch\b/u.test(source.bare)) return false
          return !importsOf(source).some(({ names }) => names.includes('$fetch'))
        })
        .map((file) => `${file}: import { $fetch } from 'ofetch'`)
    },
  }
})

/* Каким по счёту аргументом идут опции. */
const PARAM_READERS: Record<string, number> = { getRouterParam: 2, getRouterParams: 1, getValidatedRouterParams: 2 }

/**
 * Сегмент пути читается раскодированным. Без `{ decode: true }` ключ не на латинице приходит как `%D0%91…`: ручка отвечает успехом и
 * пишет в базу вторую строку рядом с настоящей, а удаление не находит ничего. `%2F` остаётся закодированным — подменить путь нельзя.
 */
export const routerParamsGuard = defineGuard('Параметры пути', (project) => ({
  'сегмент читается с { decode: true }'() {
    return serverFiles(project).flatMap((file) =>
      Object.entries(PARAM_READERS).flatMap(([name, position]) =>
        findCalls(project.source(file), new RegExp(String.raw`(?<![\w$.])${name}\(`, 'gu'))
          .filter(({ args }) => !/\bdecode\s*:\s*true\b/u.test(args[position] ?? ''))
          .map(({ line }) => `${file}:${line}: ${name}(…, { decode: true })`),
      ),
    )
  },
}))

/** Файлы, где голый каст к json допустим, и причина. */
export interface DrizzleJsonOptions {
  except?: Exceptions
}

/**
 * Готовая строка JSON уходит в SQL как `${json}::text::jsonb`. Параметр с кастом `::jsonb` postgres-js сериализует сам, и строка кодируется
 * второй раз: запрос проходит, а в базе вместо объекта лежит строка.
 */
export const drizzleJsonGuard = defineGuard('JSON в SQL', (project, { except = {} }: DrizzleJsonOptions = {}) => {
  const bareCasts = (): { file: string; line: number }[] =>
    project.files('{server,scripts,shared,test,packages}/**/*.ts').flatMap((file) => {
      const { code, bare } = project.source(file)
      /* Скобка, которая осталась в `bare`, закрывает `${…}`; скобка из текста SQL там погашена. */
      return [...code.matchAll(/\}\s*::\s*jsonb?\b/gu)]
        .filter(({ index }) => bare[index] === '}')
        .map(({ index }) => ({ file, line: lineOf(code, index) }))
    })
  return {
    'параметр не приводится к json напрямую': () =>
      bareCasts()
        .filter(({ file }) => !(file in except))
        .map(({ file, line }) => `${file}:${line}: пишите \${JSON.stringify(x)}::text::jsonb`),
    'исключения ещё нужны': () =>
      staleExceptions(
        except,
        bareCasts().map(({ file }) => file),
      ),
  }
})

interface FilterRule {
  pattern: RegExp
  /** Искать во всём вызове, а не только в `where`. */
  wholeCall?: true
  fix: string
}

/* Опасное по одному виду фильтра: то, что типы пропускают. */
const FILTER_RULES: readonly FilterRule[] = [
  { pattern: /\b(?:OR|AND)\s*:\s*\[\s*\]/u, fix: 'пустой массив в OR/AND бросает ошибку — уберите ключ' },
  {
    pattern: /\b(?:OR|AND)\s*:(?!\s*\[)|\b(?:OR|AND)\s*:\s*\[\s*\.\.\./u,
    fix: 'массив в OR/AND не литералом: пустым он бросит ошибку — проверьте длину и опустите ключ',
  },
  {
    pattern: /[\w$]+\s*:\s*\{\s*\}/u,
    fix: 'пустой {} пропускается, а не значит «есть записи» — пишите связь: true или связь: false',
  },
  { pattern: /\bRAW\s*:/u, fix: 'RAW не видит алиасов связей во вложенном подзапросе — опишите условие объектом' },
  {
    pattern: /\borderBy\s*:\s*(?:\(|function\b|[A-Za-z_$][\w$]*\s*=>)/u,
    wholeCall: true,
    fix: "orderBy колбэком не видит алиасов связей — orderBy: { поле: 'asc' }",
  },
  {
    pattern: /(?<![\w$])(?!(?:eq|ne|gt|gte|lt|lte|in|notIn|NOT)\s*:)[\w$]+\s*:\s*new\s+Date\b/u,
    fix: 'дата значением колонки молча выпадает из WHERE (drizzle#6638) — { eq: дата } или { gte: дата }',
  },
  {
    pattern: /\bas\s+(?:never|any|unknown)\b/u,
    fix: 'приведение типа гасит проверку, которая ловит undefined и голую дату, — поправьте значение',
  },
]

interface Query {
  file: string
  source: Source
  call: Call
  /** Диапазоны значений `where`, в том числе у вложенных связей. */
  filters: { from: number; to: number }[]
}

function relationalQueries(project: Checkout): Query[] {
  return serverFiles(project).flatMap((file) => {
    const source = project.source(file)
    return findCalls(source, /\.query\.\w+\.(?:findMany|findFirst)\(/gu).map((call) => {
      const inside = source.bare.slice(call.open, call.close)
      const filters = [...inside.matchAll(/(?<=[{,]\s*)where\s*(?::|(?=[,}]))/gu)].map((match) => {
        const from = call.open + match.index
        return { from, to: Math.max(from + match[0].length, valueEnd(source.bare, from + match[0].length)) }
      })
      return { file, source, call, filters }
    })
  })
}

const DIAGNOSTIC = /^(?<file>\S.*?)\((?<line>\d+),(?<column>\d+)\): error (?<message>.*)$/u

interface Diagnostic {
  file: string
  offset: number
  message: string
}

/**
 * Ошибки типов сервера при `exactOptionalPropertyTypes`. Обычный typecheck молчит: поля фильтра необязательны, и `string | undefined` в них
 * проходит. Флаг передаётся командой, поэтому в проекте ничего не пишется.
 */
function strictDiagnostics(project: Checkout, queries: readonly Query[]): Diagnostic[] {
  const config = '.nuxt/tsconfig.server.json'
  if (!project.exists(config)) throw new Error(`${config}: файла нет — выполните nuxt prepare`)
  const flags = [
    '--exactOptionalPropertyTypes',
    '--noEmit',
    '--incremental',
    'false',
    '--listFiles',
    '--all',
    '--pretty',
    'false',
  ]
  const { stdout, stderr } = spawnSync(process.execPath, ['check', '-p', config, ...flags], {
    cwd: project.root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  const output = `${stdout}
${stderr}`
  const checked = new Set(output.split('\n'))
  const skipped = queries.find(({ file }) => !checked.has(`${project.root}/${file}`))
  if (skipped !== undefined) throw new Error(`bun check не проверил ${skipped.file}:\n${output.slice(0, 2_000)}`)

  const diagnostics: Diagnostic[] = []
  for (const line of output.split('\n')) {
    const { file, line: row, column, message } = DIAGNOSTIC.exec(line)?.groups ?? {}
    if (file !== undefined && message !== undefined) {
      const before = project
        .text(file)
        .split('\n')
        .slice(0, Number(row) - 1)
      const offset = before.reduce((total, text) => total + text.length + 1, 0) + Number(column) - 1
      diagnostics.push({ file, offset, message })
    } else if (/^\s+\S/u.test(line)) {
      /* Отступленные строки — пояснения: в них названо свойство, на котором типы разошлись. */
      const last = diagnostics.at(-1)
      if (last !== undefined) last.message += `\n${line.trim()}`
    }
  }
  return diagnostics
}

/** Фильтры реляционных запросов drizzle: значения, на которых запрос падает или молча теряет условие. */
export const drizzleFiltersGuard = defineGuard('Фильтры drizzle', (project) => ({
  'в where нет форм, которые теряют условие или падают'() {
    return relationalQueries(project).flatMap(({ file, source, call, filters }) =>
      FILTER_RULES.flatMap(({ pattern, wholeCall, fix }) =>
        (wholeCall ? [{ from: call.open, to: call.close }] : filters).flatMap(({ from, to }) => {
          const match = pattern.exec(source.bare.slice(from, to))
          return match === null ? [] : [`${file}:${lineOf(source.bare, from + match.index)}: ${fix}`]
        }),
      ),
    )
  },
  'значение в where не бывает undefined или голой датой'() {
    const queries = relationalQueries(project)
    if (queries.length === 0) return []
    return strictDiagnostics(project, queries)
      .filter(({ file, offset, message }) =>
        queries.some(
          (query) =>
            query.file === file &&
            (query.filters.some(({ from, to }) => offset >= from && offset < to) ||
              /* `where: условие ? {…} : undefined` — ошибка стоит на аргументе целиком. */
              (message.includes("property 'where'") && offset >= query.call.open && offset <= query.call.close)),
        ),
      )
      .map(
        ({ file, offset, message }) =>
          `${file}:${lineOf(project.text(file), offset)}: ${message.split('\n')[0]} — необязательное условие пишется \`?? EmptyFilter\`, дата — { eq: дата }`,
      )
  },
}))
