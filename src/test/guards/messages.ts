import { at, type Checkout, list, textAt } from './checkout.ts'
import { defineGuard } from './guard.ts'
import { codeText } from './icons.ts'

const DEPENDENCY = '@nuxtjs/i18n'

function* keysOf(messages: unknown, path = ''): Generator<string> {
  if (typeof messages !== 'object' || messages === null) yield path
  else for (const [key, own] of Object.entries(messages)) yield* keysOf(own, path === '' ? key : `${path}.${key}`)
}

/** By the code of a language: its keys in the JSON files the project has listed. */
async function messagesOf(project: Checkout): Promise<Map<string, Set<string>>> {
  if (!(DEPENDENCY in project.dependencies())) return new Map()
  const config = await project.nuxtConfig()
  const folder = `i18n/${textAt(config, 'i18n.langDir') || 'locales'}`
  return new Map(
    list(at(config, 'i18n.locales')).map((locale) => {
      const files = [at(locale, 'file'), ...list(at(locale, 'files'))].map(
        (file) => textAt({ file }, 'file') || textAt(file, 'path'),
      )
      const messages = files.filter((file) => file.endsWith('.json')).map((file) => project.json(`${folder}/${file}`))
      return [textAt(locale, 'code'), new Set(messages.flatMap((own) => [...keysOf(own)]))]
    }),
  )
}

/* `t('orders.title')`, `$t(…)`, `te(…)`, `keypath="…"`. A key put together at run time is not a literal, and is not checked. */
const USED =
  /(?:(?<![\w.$])\$?te?|\$i18n\.te?|\bi18n\.te?)\(\s*(?<quote>['"`])(?<called>[\w.-]+)\k<quote>|\bkeypath="(?<named>[\w.-]+)"/gu
const HAS_T = /\buseI18n\b|\$i18n\b|\$t\(|\bkeypath=/u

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
      if (!HAS_T.test(text)) return []
      const used = Array.from(text.matchAll(USED), ({ groups }) => groups?.called ?? groups?.named ?? '')
      return [...new Set(used)].filter((key) => !all.has(key)).map((key) => `${file}: «${key}» is in no message file`)
    })
  },
}))
