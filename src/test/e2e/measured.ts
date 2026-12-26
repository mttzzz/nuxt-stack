/* What `firstScreenTest` measured, for `nuxt-stack check`: a green test says no numbers, and a version that made every page a little heavier would
   be seen only at the one that crosses the limit. A file per page: the tests run in several workers. */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const FOLDER = '.tmp/first-screen'

/** Kilobytes over the network and how many waits stand in a row. */
export interface Measured {
  js: number
  css: number
  font: number
  steps: number
}

/** `page` is the path of the test, the key in the file of accepted numbers. */
export function recordMeasured(page: string, measured: Measured): void {
  mkdirSync(FOLDER, { recursive: true })
  const name = createHash('sha256').update(page).digest('hex').slice(0, 16)
  writeFileSync(join(FOLDER, `${name}.json`), JSON.stringify([page, measured]))
}

export const forgetMeasured = (): void => rmSync(FOLDER, { recursive: true, force: true })

/** The pages measured since `forgetMeasured`, by name; `undefined`: none. */
export function readMeasured(): Record<string, Measured> | undefined {
  if (!existsSync(FOLDER)) return undefined
  const entries = readdirSync(FOLDER).map((file): [string, Measured] =>
    JSON.parse(readFileSync(join(FOLDER, file), 'utf8')),
  )
  return Object.fromEntries(entries.toSorted(([one], [other]) => (one < other ? -1 : 1)))
}
