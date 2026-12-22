import { matchesGlob } from 'node:path'

import { FACTORY_ICON_SCAN } from '../../defaults/setup.ts'
import { at, type Checkout, list, record, textAt, usesStack } from './checkout.ts'
import { defineGuard } from './guard.ts'
import { readVueSource } from './source.ts'

/* Умолчания сканера `@nuxt/icon` при `scan: true` и без своих списков. */
const SCAN_INCLUDE = ['**/*.{vue,jsx,tsx,md,mdc,mdx,yml,yaml}']
const SCAN_EXCLUDE = ['node_modules', 'dist', 'build', 'coverage', 'test', 'tests', '.*']

/** Набор → имена в нём; `undefined` — набор из каталога файлов, имена его не проверить. */
type Collections = Map<string, Set<string> | undefined>

function collections(project: Checkout, config: unknown): Collections {
  const found: Collections = new Map()
  for (const name of Object.keys(project.dependencies())) {
    const prefix = /^@iconify-json\/(?<prefix>.+)$/u.exec(name)?.groups?.prefix
    if (prefix === undefined) continue
    const set = project.json(`node_modules/${name}/icons.json`)
    found.set(prefix, new Set([...Object.keys(record(at(set, 'icons'))), ...Object.keys(record(at(set, 'aliases')))]))
  }
  for (const own of list(at(config, 'icon.customCollections'))) {
    const icons = at(own, 'icons')
    found.set(textAt(own, 'prefix'), icons === undefined ? undefined : new Set(Object.keys(record(icons))))
  }
  return found
}

/* Имя в `i-<набор>-<имя>` или `<набор>:<имя>`. Собранное в рантайме (`i-lucide-${…}`) литералом не является. */
function iconPattern(prefixes: Iterable<string>): RegExp {
  /* Длинный префикс раньше короткого: иначе `simple-icons` распался бы. */
  const names = [...prefixes].toSorted((a, b) => b.length - a.length).join('|')
  const icon = String.raw`[a-z0-9]+(?:-[a-z0-9]+)*`
  return new RegExp(
    String.raw`(?<![\w-])(?:i-(?<first>${names})-(?<one>${icon})|(?<second>${names}):(?<two>${icon}))(?![\w-]|\$\{)`,
    'gu',
  )
}

interface Usage {
  file: string
  text: string
  prefix: string
  name: string
}

/* Текст без комментариев: пример неверного имени в комментарии — не поломка. Разметка `.vue` берётся вместе со скриптами. */
function codeText(project: Checkout, file: string): string {
  if (!file.endsWith('.vue')) return project.source(file).code
  const text = project.text(file)
  const markup = text.replaceAll(/<!--[\s\S]*?-->|<(?<tag>script|style)\b[\s\S]*?<\/\k<tag>>/gu, '')
  return `${markup}\n${readVueSource(text).code}`
}

function usagesOf(project: Checkout, files: string, found: Collections): Usage[] {
  if (found.size === 0) return []
  const pattern = iconPattern(found.keys())
  return project
    .files(files)
    .filter((file) => !/\.(?:test|spec)\.ts$/u.test(file))
    .flatMap((file) =>
      [...codeText(project, file).matchAll(pattern)].map(({ 0: text, groups = {} }) => ({
        file,
        text,
        prefix: groups.first ?? groups.second ?? '',
        name: groups.one ?? groups.two ?? '',
      })),
    )
}

/** Файлы, которые прочитает сканер. `false` — проект скан выключил. */
function scannedFiles(project: Checkout, config: unknown): Set<string> {
  const scan = at(config, 'icon.clientBundle.scan') ?? (usesStack(config) ? FACTORY_ICON_SCAN : false)
  if (scan === false) return new Set()
  const globs = (key: string, fallback: string[]): string[] => {
    const own = at(scan, key)
    return own === undefined ? fallback : list(own).map(String)
  }
  const exclude = globs('globExclude', SCAN_EXCLUDE)
  return new Set(
    globs('globInclude', SCAN_INCLUDE)
      .filter((pattern) => !pattern.includes('node_modules'))
      .flatMap((pattern) => project.files(pattern))
      .filter((file) => !exclude.some((skip) => matchesGlob(file, skip) || matchesGlob(file, `${skip}/**`))),
  )
}

/**
 * Имена иконок. Опечатка в имени — пустое место на экране и `failed to load icon` в Sentry. Иконка, которой нет в сборке, приезжает
 * отдельным запросом после первого кадра, а без сети или CDN не приезжает вовсе.
 */
export const iconNamesGuard = defineGuard('Иконки', (project) => ({
  async 'имя есть в установленном наборе'() {
    const found = collections(project, await project.nuxtConfig())
    const unknown = usagesOf(project, '{app,shared,server}/**/*.{vue,ts}', found)
      .filter(({ prefix, name }) => found.get(prefix)?.has(name) === false)
      .map(({ file, text, prefix }) => `${file}: ${text} — в наборе ${prefix} такой иконки нет`)
    return [...new Set(unknown)]
  },
  async 'иконка из app/ и shared/ едет со сборкой'() {
    const dependencies = project.dependencies()
    if (!('@nuxt/ui' in dependencies) && !('@nuxt/icon' in dependencies)) return []
    const config = await project.nuxtConfig()
    const found = collections(project, config)
    if (found.size === 0) return []
    /* Свои наборы модуль кладёт в сборку целиком. */
    const own = new Set(list(at(config, 'icon.customCollections')).map((set) => textAt(set, 'prefix')))
    const pattern = iconPattern(found.keys())
    const listed = new Set(
      list(at(config, 'icon.clientBundle.icons')).flatMap((icon) =>
        [...String(icon).matchAll(pattern)].map(
          ({ groups = {} }) => `${groups.first ?? groups.second}:${groups.one ?? groups.two}`,
        ),
      ),
    )
    const scanned = scannedFiles(project, config)
    const missing = usagesOf(project, '{app,shared}/**/*.{vue,ts}', found)
      .filter(({ file, prefix, name }) => !scanned.has(file) && !own.has(prefix) && !listed.has(`${prefix}:${name}`))
      .map(
        ({ file, text }) =>
          `${file}: ${text} не видит скан — добавьте файл в icon.clientBundle.scan или имя в icon.clientBundle.icons`,
      )
    return [...new Set(missing)]
  },
}))
