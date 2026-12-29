import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { at, type Checkout, list, textAt } from './checkout.ts'
import { defineGuard } from './guard.ts'
import { codeText } from './icons.ts'

const DEPENDENCY = '@nuxtjs/i18n'
const WORDS = fileURLToPath(new URL('../../words', import.meta.url))

function* keysOf(messages: unknown, path = ''): Generator<string> {
  if (typeof messages !== 'object' || messages === null) yield path
  else for (const [key, own] of Object.entries(messages)) yield* keysOf(own, path === '' ? key : `${path}.${key}`)
}

/** By the code of a language: its keys, where all messages are in the JSON files the project has listed. Those of another kind are known only to a build. */
async function messagesOf(project: Checkout): Promise<Map<string, Set<string>>> {
  if (!(DEPENDENCY in project.dependencies())) return new Map()
  const config = await project.nuxtConfig()
  const folder = `i18n/${textAt(config, 'i18n.langDir') || 'locales'}`
  const own = project.files(`i18n/${(textAt(config, 'i18n.vueI18n') || 'i18n.config').replace(/\.\w+$/u, '')}.*`)
  if (own.some((file) => /\bmessages\b/u.test(project.text(file)))) return new Map()
  const listed = list(at(config, 'i18n.locales')).map((locale) => ({
    code: textAt(locale, 'code'),
    files: [at(locale, 'file'), ...list(at(locale, 'files'))]
      .map((file) => textAt({ file }, 'file') || textAt(file, 'path'))
      .filter(Boolean),
  }))
  if (listed.some(({ files }) => files.length === 0 || files.some((file) => !file.endsWith('.json')))) return new Map()
  return new Map(
    listed.map(({ code, files }) => [
      code,
      new Set(files.flatMap((file) => [...keysOf(project.json(`${folder}/${file}`))])),
    ]),
  )
}

/** The package has such a word: `stack.<part>.<word>`. */
async function isOurs(key: string): Promise<boolean> {
  const [, part = '', ...path] = key.split('.')
  const file = join(WORDS, part, 'ru.ts')
  if (part === '' || !existsSync(file)) return false
  const { default: words }: { default: unknown } = await import(file)
  return ['string', 'function'].includes(typeof at(words, path.join('.')))
}

/* `t('orders.title')`, `$t(…)`, `te(…)`, `t(isNew ? 'orders.new' : 'orders.old')`, `keypath="…"`. A key put together at run time is not a literal,
   and is not checked. */
const CALL = String.raw`(?:(?<![\w.$])\$?te?|(?:\$i18n|\bi18n)\??\.te?)\(\s*(?:[^'"\x60()\n]*\?\s*)?`
const KEY = String.raw`['"\x60](?<called>[\w.-]+)['"\x60](?:\s*:\s*['"\x60](?<other>[\w.-]+)['"\x60])?`
const USED = new RegExp(String.raw`${CALL}${KEY}\s*[,)]|\bkeypath="(?<named>[\w.-]+)"`, 'gu')
const HAS_T = /\buseI18n\b|\$i18n\b|\bi18n\??\.t|\$t\(|\bkeypath=/u

const OWN = /<i18n[\s>]|\buseI18n\(\s*\{[^}]*\bmessages\b/u

/**
 * Messages of `@nuxtjs/i18n`. The module checks neither: a key missing in one language shows its own name on the screen, and only to those who
 * read that language. `stack.*`, the words of the package that the project says its own way, may be in one language alone.
 */
export const messagesGuard = defineGuard('Messages', (project) => ({
  async 'every language has the same keys'() {
    const messages = await messagesOf(project)
    const all = new Set([...messages.values()].flatMap((keys) => [...keys]))
    return [...messages].flatMap(([code, keys]) =>
      [...all]
        .filter((key) => !key.startsWith('stack.') && !keys.has(key))
        .map((key) => `${code}: no «${key}», another language has it`),
    )
  },
  async 'a key in the code exists'() {
    const messages = await messagesOf(project)
    if (messages.size === 0) return []
    const all = new Set([...messages.values()].flatMap((keys) => [...keys]))
    return project.files('{app,shared}/**/*.{vue,ts}').flatMap((file) => {
      const text = codeText(project, file)
      /* A component may keep messages of its own. */
      if (!HAS_T.test(text) || OWN.test(text)) return []
      const used = Array.from(text.matchAll(USED), ({ groups }) => [groups?.called, groups?.other, groups?.named])
        .flat()
        .filter((key) => key !== undefined)
      return [...new Set(used)].filter((key) => !all.has(key)).map((key) => `${file}: «${key}» is in no message file`)
    })
  },
  async 'a word of the package said another way is one it has'() {
    const found: string[] = []
    for (const [code, keys] of await messagesOf(project)) {
      for (const key of keys) {
        if (key.startsWith('stack.') && !(await isOurs(key)))
          found.push(`${code}: the package has no word «${key}»: src/words of the package lists them`)
      }
    }
    return found
  },
}))
