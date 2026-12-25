import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

import { importModule } from '@nuxt/kit'

/* Встроенные скрипты сервер вставляет в разметку сам, и сборщик их не видит: без минификации их отступы и имена ехали бы в каждой странице. */

interface TemplateLiteral {
  start: number
  end: number
  quasis: { value: { cooked: string | null } }[]
}

/* Что нужно от Vite. Его типы не берём: при изолированной установке TypeScript проекта их рядом с пакетом не найдёт. */
interface Vite {
  minify: (
    file: string,
    code: string,
    options: { compress: false },
  ) => Promise<{ code: string; errors: { message: string }[] }>
  parseSync: (file: string, code: string) => { program: object }
  Visitor: new (visitor: { TemplateLiteral: (node: TemplateLiteral) => void }) => { visit: (program: object) => void }
}

/* Vite — зависимость самого Nuxt: он стоит у каждого проекта, а пакету при изолированной установке не виден. */
function importVite(): Promise<Vite> {
  const nuxt = createRequire(import.meta.url).resolve('nuxt/package.json')
  const builder = createRequire(nuxt).resolve('@nuxt/vite-builder')
  return importModule<Vite>('vite', { url: pathToFileURL(builder) })
}

/** Тот же скрипт короче: синтаксис остаётся ES5, а внутри `<script>` он безопасен. */
export async function minifyInline(source: string): Promise<string> {
  const { minify, parseSync, Visitor } = await importVite()
  /* Без `compress`: тот переписывает код под свежий синтаксис, а пробелы и имена и так дают почти весь выигрыш. */
  const { code, errors } = await minify('inline.js', source, { compress: false })
  /* С ошибкой минификатор отдаёт пустую строку: скрипт пропал бы молча. */
  if (errors.length > 0) throw new Error(`[nuxt-stack] встроенный скрипт не минифицирован: ${errors[0]?.message}`)

  /* Строки он печатает в обратных кавычках, а в ES5 их нет. */
  let result = ''
  let end = 0
  new Visitor({
    TemplateLiteral(node) {
      result += code.slice(end, node.start) + JSON.stringify(node.quasis[0]?.value.cooked)
      end = node.end
    },
  }).visit(parseSync('inline.js', code).program)
  /* Экранирование из исходника минификатор снял: `</script` закрыл бы тег, после `<!--` браузер не нашёл бы его конца, а U+2028 и U+2029
     внутри строки ES5 — синтаксическая ошибка. */
  return (result + code.slice(end)).replaceAll(
    /<(?=\/script|!--)|[\u2028\u2029]/giu,
    (char) => `\\u${(char.codePointAt(0) ?? 0).toString(16).padStart(4, '0')}`,
  )
}
