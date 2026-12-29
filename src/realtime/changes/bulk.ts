import { getColumns } from 'drizzle-orm'

import { type Circle, isCircle } from '../protocol.ts'
import { idOf, type Watched } from './tables.ts'

/* A BULK GIVES UP THE IDS AND KEEPS THE CIRCLES: ten thousand rows of an import may concern forty people. For that it has to be known
   what `circlesOf` makes of a row without its id, and nobody is asked to declare it: the function is asked with two ids that no row has.
   What does not change does not depend on the id. What ends with it, `item/claims/<id>`, becomes `item/claims/*`, whoever has a record open.
   Anything else, `user/<id>` of a table of people, needs the id itself. */

/* Of a shape that a function of the project may take apart. Unlike in every remainder that a `%` may ask for: 2, 3, 4, 5, 7, 10. */
const NUMBERS = [1_000_000_007, 2_000_000_136] as const
const TEXTS = ['7d0e6a52-93b1-4c1f-8a6e-51f0c2b9d3a4', 'c81f3b90-2e47-4d65-b0a8-e6942d7f1c5b'] as const

type Row = Readonly<Record<string, unknown>>

function probesOf({ table }: Watched, id: string): readonly (string | number)[] {
  const dataType = getColumns(table)[id]?.dataType ?? ''
  if (dataType.startsWith('number')) return NUMBERS
  return /int64|numeric/u.test(dataType) ? NUMBERS.map(String) : TEXTS
}

const openOf = (circle: Circle, id: string | number): Circle =>
  circle.startsWith('item/') && circle.endsWith(`/${String(id)}`)
    ? `item/${circle.slice(5, -String(id).length)}*`
    : circle

/** The circles of a row whose id is not known; `undefined`: they cannot be told without it. */
export function circlesWithoutId(watched: Watched, id: string, row: Row): readonly Circle[] | undefined {
  const [one, other] = probesOf(watched, id).map((probe) =>
    watched
      .circlesOf({ ...row, [id]: probe })
      .filter(isCircle)
      .map((circle) => openOf(circle, probe)),
  )
  return one!.length === other!.length && one!.every((circle, index) => circle === other![index]) ? one : undefined
}

/** `item/claims/17` as `item/claims/*`. */
export const openItemsOf = (circles: readonly Circle[], id: unknown): Circle[] =>
  circles.map((circle) => openOf(circle, String(id)))

/** The column a bulk does without; `undefined`: there is no id among the columns, or the circles need it. Asked of a made-up row: a table
 *  that is misjudged by it is told to everybody in a bulk, see `mergeChanges`. */
export function spareIdOf(watched: Watched): string | undefined {
  const id = idOf(watched)
  /* The circles of a child are made of its owner's columns. */
  if (id === undefined || watched.of) return id
  const columns = getColumns(watched.table)
  const row = Object.fromEntries(
    watched.columns.map((key) => {
      const dataType = columns[key]?.dataType ?? ''
      return [key, dataType.startsWith('number') ? 1 : dataType === 'boolean' ? true : '1']
    }),
  )
  try {
    return circlesWithoutId(watched, id, row) && id
  } catch {
    return undefined
  }
}
