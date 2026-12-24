import type { Nuxt } from 'nuxt/schema'

import { isFields } from '../errors/fields.ts'

/** Кусок темы Nuxt UI: слоты, варианты и сочетания вариантов. */
export interface Theme {
  readonly [name: string]: string | boolean | Theme | readonly (string | Theme)[]
}

/* Своё главнее; списки сочетаний складываются, и своё — последним. */
function under(own: unknown, factory: unknown): unknown {
  if (Array.isArray(own) && Array.isArray(factory)) return [...(factory as unknown[]), ...(own as unknown[])]
  if (!isFields(own) || !isFields(factory)) return own === undefined ? factory : own
  const names = new Set([...Object.keys(factory), ...Object.keys(own)])
  return Object.fromEntries(Array.from(names, (name) => [name, under(own[name], factory[name])]))
}

function classesOf(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (!isFields(value) && !Array.isArray(value)) return []
  return Object.values(value).flatMap(classesOf)
}

/** Кладёт заводскую тему под свою. Классы Tailwind берёт из файлов проекта и тем Nuxt UI, а эти лежат в пакете: отдаём их ему списком. */
export function addTheme(theme: Theme, nuxt: Nuxt): void {
  Object.assign(nuxt.options.appConfig, under(nuxt.options.appConfig, { ui: theme }))
  nuxt.hook('app:templates', ({ templates }) => {
    const styles = templates.find(({ filename }) => filename === 'ui.css')
    const { getContents } = styles ?? {}
    if (styles === undefined || getContents === undefined) {
      throw new Error('[nuxt-stack] у Nuxt UI нет шаблона `ui.css`: классы заводской темы некуда добавить')
    }
    styles.getContents = async (data) =>
      `${await getContents(data)}\n@source inline("${classesOf(theme).join(' ')}");\n`
  })
}
