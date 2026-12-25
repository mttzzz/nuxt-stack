import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

import { importModule } from '@nuxt/kit'

/* The server inserts inline scripts into the markup itself, and the bundler does not see them:
   without minification their indentation and names would ship in every page. */

interface TemplateLiteral {
  start: number
  end: number
  quasis: { value: { cooked: string | null } }[]
}

/* What is needed from Vite. We do not use its types: with an isolated install the project's TypeScript
   will not find them next to the package. */
interface Vite {
  minify: (
    file: string,
    code: string,
    options: { compress: false },
  ) => Promise<{ code: string; errors: { message: string }[] }>
  parseSync: (file: string, code: string) => { program: object }
  Visitor: new (visitor: { TemplateLiteral: (node: TemplateLiteral) => void }) => { visit: (program: object) => void }
}

/* Vite is a dependency of Nuxt itself: every project has it, but with an isolated install the package cannot see it. */
function importVite(): Promise<Vite> {
  const nuxt = createRequire(import.meta.url).resolve('nuxt/package.json')
  const builder = createRequire(nuxt).resolve('@nuxt/vite-builder')
  return importModule<Vite>('vite', { url: pathToFileURL(builder) })
}

/** The same script, shorter: the syntax stays ES5, and it is safe inside `<script>`. */
export async function minifyInline(source: string): Promise<string> {
  const { minify, parseSync, Visitor } = await importVite()
  /* No `compress`: it rewrites the code into newer syntax, and whitespace and names already give almost all the gain. */
  const { code, errors } = await minify('inline.js', source, { compress: false })
  /* On an error the minifier returns an empty string: the script would disappear silently. */
  if (errors.length > 0) throw new Error(`[nuxt-stack] встроенный скрипт не минифицирован: ${errors[0]?.message}`)

  /* It prints strings in backticks, and ES5 has none. */
  let result = ''
  let end = 0
  new Visitor({
    TemplateLiteral(node) {
      result += code.slice(end, node.start) + JSON.stringify(node.quasis[0]?.value.cooked)
      end = node.end
    },
  }).visit(parseSync('inline.js', code).program)
  /* The minifier dropped the escaping present in the source: `</script` would close the tag,
     after `<!--` the browser would not find its end, and U+2028 and U+2029 inside a string
     are a syntax error in ES5. */
  return (result + code.slice(end)).replaceAll(
    /<(?=\/script|!--)|[\u2028\u2029]/giu,
    (char) => `\\u${(char.codePointAt(0) ?? 0).toString(16).padStart(4, '0')}`,
  )
}
