import { defineGuard } from './guard.ts'
import { closing, lineOf, type Source, valueEnd } from './source.ts'

const HOOK = /(?<quote>["'`])app:manifest:update\k<quote>\s*(?<after>,|:|\()/gu
const CLICK = /\bonClick\s*(?<after>:|\()/u
/* A reload of its own: by means of Nuxt or the browser. */
const RELOAD = /\breloadNuxtApp\b|\blocation\.reload\b/u

/* Handler code without strings: a property value or a `hook(…)` argument, for an object method its body. */
function handlerText({ bare }: Source, start: number, after: string): string {
  if (after !== '(') return bare.slice(start, valueEnd(bare, start))
  const open = bare.indexOf('{', closing(bare, start - 1))
  return bare.slice(start, closing(bare, open) + 1)
}

/* Body of the function declared in this same file under this name: a block, or an arrow expression up to the end of the line. A variable
   holding a non-function yields an empty string: it has no end, and the whole rest of the file would get into the "body". */
function localBody({ bare }: Source, name: string): string {
  const declaration = new RegExp(
    String.raw`\bfunction\s+${name}\s*(?=\()|\b(?:const|let)\s+${name}\s*=\s*(?:async\s*)?(?:function\s*)?(?=\(|[\w$]+\s*=>)`,
    'u',
  ).exec(bare)
  if (declaration === null) return ''
  const from = declaration.index + declaration[0].length
  const body = /\{|=>\s*\{?/gu
  body.lastIndex = bare[from] === '(' ? closing(bare, from) + 1 : from
  const opening = body.exec(bare)
  if (opening === null) return ''
  const open = opening.index + opening[0].length - 1
  if (bare[open] === '{') return bare.slice(open, closing(bare, open) + 1)
  const end = bare.indexOf('\n', open + 1)
  return bare.slice(open + 1, end === -1 ? undefined : end)
}

/* Without `onClick`: a reload by a notification button is a person's decision, not the handler's. */
function withoutClicks(code: string): string {
  let rest = code
  for (let match = CLICK.exec(rest); match !== null; match = CLICK.exec(rest)) {
    const from = match.index + match[0].length
    const to = match.groups?.after === ':' ? valueEnd(rest, from) : closing(rest, rest.indexOf('{', from)) + 1
    rest = rest.slice(0, match.index) + rest.slice(to)
  }
  return rest
}

function reloads(source: Source, handler: string): boolean {
  const automatic = withoutClicks(handler)
  if (RELOAD.test(automatic)) return true
  const names = automatic.match(/(?<![\w$.])[A-Za-z_$][\w$]*/gu) ?? []
  return [...new Set(names)].some((name) => RELOAD.test(localBody(source, name)))
}

/**
 * `app:manifest:update` does not reload by itself. The package owns the reload after a rollout: it waits for a navigation and asks
 * `canReload`, while a reload of its own in the handler defeats this and wipes what has been typed.
 */
export const manifestReloadGuard = defineGuard('Перезагрузка после выкатки', (project) => ({
  'обработчик app:manifest:update не перезагружает сам'() {
    return project.files('app/**/*.{ts,vue}').flatMap((file) => {
      const source = project.source(file)
      return [...source.code.matchAll(HOOK)]
        .filter((match) => {
          const start = match.index + match[0].length
          return reloads(source, handlerText(source, start, match.groups?.after ?? ''))
        })
        .map(
          ({ index }) =>
            `${file}:${lineOf(source.code, index)}: перезагрузка в app:manifest:update — уберите, пакет перезагрузит сам и спросит canReload`,
        )
    })
  },
}))
