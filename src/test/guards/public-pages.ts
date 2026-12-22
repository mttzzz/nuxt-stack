import { at, type Checkout, list } from './checkout.ts'
import { defineGuard, type Exceptions, staleExceptions } from './guard.ts'
import { findCalls, type Source } from './source.ts'

const PAGE_DIRECTORIES = ['pages', 'app/pages', 'layers/*/pages', 'layers/*/app/pages']

/** То, что стоит в скобках `definePageMeta`: код и он же без содержимого строк. */
function metaOf(project: Checkout, file: string): Source {
  const source = project.source(file)
  const calls = findCalls(source, /\bdefinePageMeta\s*\(/gu)
  const cut = (text: string): string => calls.map(({ open, close }) => text.slice(open, close + 1)).join('\n')
  return { code: cut(source.code), bare: cut(source.bare) }
}

function isPublic({ code, bare }: Source): boolean {
  /* Совпадение внутри строки — не настройка: в `bare` на его месте пробелы. */
  const marks = code.matchAll(/\baccess\s*:\s*(?<quote>["'`])public\k<quote>/gu)
  return [...marks].some(({ index }) => bare.startsWith('access', index))
}

/** Страницы с `access: 'public'` и вложенные в них: мету родителя наследуют и они. */
function publicFiles(project: Checkout): string[] {
  const files = PAGE_DIRECTORIES.flatMap((directory) => project.files(`${directory}/**/*.vue`))
  const marked = files.filter((file) => isPublic(metaOf(project, file)))
  return files.filter(
    (file) => marked.includes(file) || marked.some((parent) => file.startsWith(`${parent.slice(0, -4)}/`)),
  )
}

/**
 * Страницы без входа названы и объяснены, как открытые ручки у `guestAccess`: `definePageMeta({ access: 'public' })` и адреса
 * `stack.access.publicPages`. Ключ `open` — файл страницы или адрес из настройки, значение — почему она открыта всем. Страницы, открытые
 * своим `required` у `signInRedirect`, гард не видит.
 */
export const publicPagesGuard = defineGuard('Открытые страницы', (project, open: Exceptions = {}) => {
  async function publicPages(): Promise<string[]> {
    const addresses = list(at(await project.nuxtConfig(), 'stack.access.publicPages'))
    return [...publicFiles(project), ...addresses.map(String)]
  }

  return {
    async 'открытая без входа страница названа с причиной'() {
      return (await publicPages())
        .filter((page) => !open[page]?.trim())
        .map(
          (page) => `${page}: открыта без входа — впишите в publicPages гарда с причиной или уберите access: 'public'`,
        )
    },
    async 'в списке только открытые страницы'() {
      return staleExceptions(open, await publicPages())
    },
    'открытая страница не требует права'() {
      return publicFiles(project)
        .filter((file) => /\bability\s*[:,}]/u.test(metaOf(project, file).bare))
        .map((file) => `${file}: и access: 'public', и ability — страница открыта всем, права на ней не проверить`)
    },
  }
})
