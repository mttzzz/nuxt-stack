/* `nuxt prepare` ТОЛЬКО КОГДА ОН НУЖЕН. На него уходит до половины `typecheck`, а от правки шаблона или тела функции `.nuxt` не меняется. Отпечаток
   входов лежит в самом `.nuxt`: `dev`, `build` и `prepare` чистят каталог вместе с ним, и следующий запуск готовит заново. При сомнении готовим:
   лишний запуск стоит секунд, а пропущенный показал бы ошибку, которой нет, и спрятал настоящую. */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, globSync, lstatSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

import { findCalls, readSource, readVueSource, specifiersOf } from '../test/guards/source.ts'
import { filesOf, PACKAGE_SOURCES } from '../test/stack/build.ts'

const MARK = '.nuxt/nuxt-stack.prepared'
/* Здесь Nuxt ничего не ищет, как и в `*.md` корня. Всё остальное, и незнакомое, — его вход: модуль вправе читать что угодно. */
const FOREIGN = new Set(['deploy', 'dist', 'docs', 'drizzle', 'lanes', 'node_modules', 'scripts', 'services', 'test'])
const PAGE_MACRO = /\bdefine(?:PageMeta|RouteRules)\s*\(/gu

/** Код сервера, из которого Nuxt берёт только имена файлов. Экспорты `server/utils` он видит: они есть в `#imports`. */
const isServerBody = (path: string): boolean => path.startsWith('server/') && !path.startsWith('server/utils/')

/** Что в самом файле важно для `.nuxt`; от остального зависит только он сам. */
function relevantText(path: string, file: string): string | Buffer {
  if (isServerBody(path)) return ''
  if (!path.endsWith('.vue')) return readFileSync(file)
  const text = readFileSync(file, 'utf8')
  /* `search`, а не `test`: выражение с `g` у того помнит, где остановилось. */
  if (text.search(PAGE_MACRO) === -1) return ''
  return findCalls(readVueSource(text), PAGE_MACRO)
    .flatMap(({ args }) => args)
    .join()
}

/** `nuxt.config`, свои модули и всё, что они импортируют из проекта: файл → код без комментариев. */
function configSources(root: string): Map<string, string> {
  const sources = new Map<string, string>()
  const visit = (file: string): void => {
    if (sources.has(file) || file.includes('/node_modules/')) return
    const source = readSource(readFileSync(file, 'utf8'))
    sources.set(file, source.code)
    for (const specifier of specifiersOf(source)) {
      if (specifier.startsWith('.')) visit(Bun.resolveSync(specifier, dirname(file)))
    }
  }
  for (const file of globSync(['nuxt.config.*', 'modules/**/*.{ts,mjs,js}'], { cwd: root })) visit(join(root, file))
  return sources
}

function fingerprint(root: string): string {
  const hash = createHash('sha256')
  const add = (name: string, value: string | Buffer): void => {
    hash.update(`${name}\0`).update(value).update('\0')
  }
  const isWatched = (name: string, isDirectory: boolean): boolean =>
    existsSync(join(root, name)) && !(isDirectory ? name.startsWith('.') || FOREIGN.has(name) : name.endsWith('.md'))
  const watched = readdirSync(root, { withFileTypes: true })
    .filter((entry) => isWatched(entry.name, entry.isDirectory()))
    .flatMap(({ name }) => filesOf(join(root, name)))
    /* Каталог отдаёт имена как попало: git и редактор пишут файл заново, и он встаёт на другое место. */
    .toSorted()
  for (const file of watched) add(file, relevantText(relative(root, file), file))

  const config = configSources(root)
  for (const [file, code] of config) add(file, code)
  /* Ключ `runtimeConfig` без значения и со значением — разные типы. */
  const words = new Set(['NODE_ENV', ...Array.from(config.values()).flatMap((code) => code.match(/\w{2,}/gu) ?? [])])
  for (const [name, value = ''] of Object.entries(process.env)) if (words.has(name)) add(name, value)

  /* Поставленные пакеты, а не обещанные: `bun.lock` приезжает с веткой раньше них. Каталог поставленного заново — новый. */
  for (const path of globSync('node_modules/{.bun/*,@*/*,*}', { cwd: root }).toSorted()) {
    add(path, String(lstatSync(join(root, path)).mtimeMs))
  }
  /* Сам пакет до выпуска кладут в node_modules мимо `bun.lock`. */
  for (const file of filesOf(PACKAGE_SOURCES)) add(file, readFileSync(file))
  return hash.digest('hex')
}

/** Что Nuxt взял оттуда, где за правками не следим: слой вне проекта, свой каталог автоимпорта на сервере. */
function overlooked(root: string): string | undefined {
  /* Слой из одних настроек путей в `.nuxt` не оставляет. */
  if (Array.from(configSources(root).values()).some((code) => /\bextends\s*:/u.test(code))) return 'слой из extends'
  for (const file of filesOf(join(root, '.nuxt')).filter((name) => name.endsWith('.d.ts'))) {
    for (const { groups } of readFileSync(file, 'utf8').matchAll(/["'](?<path>\.\.?\/[^"'*\n]+)["']/gu)) {
      const path = relative(root, resolve(dirname(file), groups?.path ?? ''))
      const [top = ''] = path.split('/')
      if (path.includes('node_modules/')) continue
      if (top === '..' || FOREIGN.has(top) || (file.endsWith('imports.d.ts') && isServerBody(path))) return path
    }
  }
  return undefined
}

export function main(): void {
  const root = process.cwd()
  if (process.env.NUXT_STACK_PREPARED === root) {
    console.log('.nuxt готов: его подготовила nuxt-stack check')
    return
  }
  const mark = join(root, MARK)
  let inputs: string | undefined
  try {
    /* До подготовки: файл, появившийся посреди неё, она могла и не увидеть. */
    inputs = fingerprint(root)
  } catch {
    /* Конфиг не разобрать, или файл исчез под руками: что не так, скажет сам Nuxt. */
  }
  if (inputs !== undefined && existsSync(mark) && readFileSync(mark, 'utf8') === inputs) {
    console.log('.nuxt актуален: nuxt prepare не нужен')
    return
  }
  rmSync(mark, { force: true })
  const { status } = spawnSync(process.execPath, ['--bun', 'nuxt', 'prepare'], { stdio: 'inherit' })
  if (status !== 0) throw new Error(`nuxt prepare упал с кодом ${status}`)
  if (inputs === undefined) return
  const unseen = overlooked(root)
  if (unseen === undefined) writeFileSync(mark, inputs)
  else console.log(`nuxt prepare будет идти каждый раз: ${unseen} — за правками там не следим`)
}
