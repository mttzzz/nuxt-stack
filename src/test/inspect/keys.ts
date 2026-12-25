/* Постоянные имена: по ним находку узнают завтра, в другой строке таблицы и на других данных. */

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
const CHANGING = new RegExp(`${UUID}|\\w*\\d\\w*`, 'giu')

/** Без чисел, дат и id: слово с цифрой завтра другое. */
export const steady = (text: string): string => text.replaceAll(CHANGING, '#')

/** Адрес маршрута так, как называется файл страницы: `/orders/:id()` — `/orders/[id]`. */
export function pageOf(route: string): string {
  return route.replaceAll(
    /:(?<name>\w+)(?<rule>\([^)]*\))?(?<repeat>[?*+])?/gu,
    (_, name: string, rule?: string, repeat?: string) => {
      if (rule === '(.*)') return `[...${name}]`
      return repeat === '?' ? `[[${name}]]` : `[${name}]`
    },
  )
}
