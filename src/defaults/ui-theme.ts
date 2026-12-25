import { createResolver } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

/** Кусок темы Nuxt UI: слоты, варианты и сочетания вариантов. */
export interface Theme {
  readonly [name: string]: string | boolean | Theme | readonly (string | Theme)[]
}

const fileOf = (component: string): string =>
  `ui/${component.replaceAll(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`)}.ts`

const added = new WeakMap<Nuxt, Theme[]>()

/**
 * Дописывает заводские классы в темы самого Nuxt UI (`.nuxt/ui/*.ts`). Класть их в `appConfig` нельзя: строку из `app.config.ts` проекта Nuxt ставит
 * вместо заводской. А поверх темы Nuxt UI складывает классы проекта сам, и в споре главнее последний — свой. Tailwind эти файлы читает.
 */
export function addTheme(theme: Theme, nuxt: Nuxt): void {
  const themes = added.get(nuxt)
  if (themes !== undefined) {
    themes.push(theme)
    return
  }
  const own = [theme]
  added.set(nuxt, own)
  const helper = createResolver(import.meta.url).resolve('./runtime/extend-theme.ts')
  nuxt.hook('modules:done', () => {
    /* Two parts of the package may both have a say about one component. */
    const factories = Map.groupBy(
      own.flatMap((part) => Object.entries(part)),
      ([component]) => component,
    )
    for (const [component, parts] of factories) {
      const file = fileOf(component)
      const template = nuxt.options.build.templates.find(({ filename }) => filename === file)
      const { getContents } = template ?? {}
      if (template === undefined || getContents === undefined) {
        throw new Error(`[nuxt-stack] у Nuxt UI нет темы \`${file}\`: заводские классы некуда добавить`)
      }
      template.getContents = async (data) => {
        const contents = await getContents(data)
        return [
          `import { extendTheme } from ${JSON.stringify(helper)}`,
          contents.replace('export default ', 'const nuxtUiTheme = '),
          `export default extendTheme(nuxtUiTheme, ${JSON.stringify(
            parts.map(([, factory]) => factory),
            undefined,
            2,
          )})\n`,
        ].join('\n\n')
      }
    }
  })
}
