/* WHO THE PERSON IS AND WHAT HE MAY, in one short word: the same on the server and in the tab, which have read the same session. */

import { stateOf } from './difference.ts'

/** `updatedAt` alone says nothing, as with the tables. By way of JSON: in the hands of either side a date may be a `Date` or a text. */
export function nameOfPerson(user: object): string {
  const { updatedAt: _, ...rest }: { updatedAt?: unknown } = { ...user }
  return stateOf(JSON.parse(JSON.stringify(rest)))!.name
}
