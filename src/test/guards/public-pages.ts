import { at, type Checkout, list } from './checkout.ts'
import { defineGuard, type Exceptions, staleExceptions } from './guard.ts'
import { findCalls, type Source } from './source.ts'

const PAGE_DIRECTORIES = ['pages', 'app/pages', 'layers/*/pages', 'layers/*/app/pages']

/** What is inside the `definePageMeta` parentheses: the code, and the same without string contents. */
function metaOf(project: Checkout, file: string): Source {
  const source = project.source(file)
  const calls = findCalls(source, /\bdefinePageMeta\s*\(/gu)
  const cut = (text: string): string => calls.map(({ open, close }) => text.slice(open, close + 1)).join('\n')
  return { code: cut(source.code), bare: cut(source.bare) }
}

function isPublic({ code, bare }: Source): boolean {
  /* A match inside a string is not a setting: `bare` has spaces in its place. */
  const marks = code.matchAll(/\baccess\s*:\s*(?<quote>["'`])public\k<quote>/gu)
  return [...marks].some(({ index }) => bare.startsWith('access', index))
}

/** Pages with `access: 'public'` and those nested in them: they inherit the parent's meta too. */
function publicFiles(project: Checkout): string[] {
  const files = PAGE_DIRECTORIES.flatMap((directory) => project.files(`${directory}/**/*.vue`))
  const marked = files.filter((file) => isPublic(metaOf(project, file)))
  return files.filter(
    (file) => marked.includes(file) || marked.some((parent) => file.startsWith(`${parent.slice(0, -4)}/`)),
  )
}

/**
 * Pages without sign-in are named and explained, like the open endpoints in `guestAccess`:
 * `definePageMeta({ access: 'public' })` and the `stack.access.publicPages` addresses.
 * The `open` key is a page file or an address from the setting, the value is why it is open to everyone.
 * The guard does not see pages opened by their own `required` in `signInRedirect`.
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
