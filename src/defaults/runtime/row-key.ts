/* THE KEY OF A TABLE'S ROW. Without `getRowId` a row is its place in the list: a new row on top left an open menu, a tick or a typed word to
   the row that came into the same place, and «Delete» in the menu was about another record. */

interface Parent {
  id: string
}

/* How many rows of the pass have asked for a key. The table asks from its first row down in one go, so two tables never mix here. */
const asked = new Map<string, number>()

/** `getRowId`: the row's own `id`; the place in the list, as the table itself does it, for a row without one; a row under a row comes under its
 *  key. The second row with an `id` gets a key of its own: rows of one key would be drawn over each other. */
export function rowKey(row: unknown, index: number, parent?: Parent): string {
  if (index === 0 && parent === undefined) asked.clear()
  const id = typeof row === 'object' && row !== null && 'id' in row ? row.id : undefined
  const own = typeof id === 'string' || typeof id === 'number' ? id : index
  const key = parent === undefined ? String(own) : `${parent.id}.${own}`
  let count = (asked.get(key) ?? 0) + 1
  asked.set(key, count)
  if (count === 1) return key
  while (asked.has(`${key}~${count}`)) count += 1
  asked.set(key, count)
  asked.set(`${key}~${count}`, 1)
  return `${key}~${count}`
}

/** `props` — the props of `UTable` from the project's `app.config.ts`: its own `getRowId` stays. */
export function giveRowKey(props: { getRowId?: unknown }): void {
  if (props.getRowId !== undefined) return
  /* Not enumerable: Nuxt UI reads it by name all the same, but a function it meets in the settings makes it build the classes of every table anew. */
  Object.defineProperty(props, 'getRowId', { value: rowKey })
}
