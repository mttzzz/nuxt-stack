/* `client.disabledRoutes` patterns. A pattern is turned into the SOURCE of a regexp without flags
   or newer constructs: the client plugin and the ES5 script of the early report execute the same text,
   so they decide the same way. */

const REGEXP_SPECIAL = /[$()*+.?[\\\]^{|}]/gu

/** Throws on `*` inside a segment and on `**` not at the end: such a pattern would silently match something other than the author meant. */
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
  /* `[\s\S]`, not a dot: a dot does not match a newline. */
  return `^${segments.join('/')}${prefix === pattern ? '' : String.raw`(?:/[\s\S]*)?`}$`
}
