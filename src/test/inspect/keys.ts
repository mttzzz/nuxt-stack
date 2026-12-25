/* Stable names: a finding is recognized by them tomorrow, in another table row and on other data. */

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
const CHANGING = new RegExp(`${UUID}|\\w*\\d\\w*`, 'giu')

/** Without numbers, dates and ids: a word with a digit will be different tomorrow. */
export const steady = (text: string): string => text.replaceAll(CHANGING, '#')

/** The route address written the way the page file is named: `/orders/:id()` — `/orders/[id]`. */
export function pageOf(route: string): string {
  return route.replaceAll(
    /:(?<name>\w+)(?<rule>\([^)]*\))?(?<repeat>[?*+])?/gu,
    (_, name: string, rule?: string, repeat?: string) => {
      if (rule === '(.*)') return `[...${name}]`
      return repeat === '?' ? `[[${name}]]` : `[${name}]`
    },
  )
}
