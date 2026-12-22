/* Шаблоны `client.disabledRoutes`. Из шаблона получается ИСТОЧНИК регулярки без флагов и новых конструкций: один и тот же текст исполняют
   клиентский плагин и ES5-скрипт раннего отчёта, поэтому решают они одинаково. */

const REGEXP_SPECIAL = /[$()*+.?[\\\]^{|}]/gu

/** Бросает на `*` внутри сегмента и на `**` не в конце: такой шаблон молча совпал бы не с тем, что имел в виду автор. */
export function routePatternSource(pattern: string): string {
  const prefix = pattern.replace(/\/\*\*$/u, '')
  const segments = prefix.split('/').map((segment) => {
    if (segment === '*') return '[^/]+'
    if (segment.includes('*')) {
      throw new Error(
        `[nuxt-stack] stack.sentry.client.disabledRoutes: шаблон ${JSON.stringify(pattern)} не поддержан. \`*\` — только целый сегмент, \`/**\` — только в конце`,
      )
    }
    return segment.replaceAll(REGEXP_SPECIAL, String.raw`\$&`)
  })
  /* `[\s\S]`, а не точка: точка не берёт перевод строки. */
  return `^${segments.join('/')}${prefix === pattern ? '' : String.raw`(?:/[\s\S]*)?`}$`
}
