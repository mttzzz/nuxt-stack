import { expect, test } from 'bun:test'
import { join } from 'node:path'

import manifest from '../../package.json' with { type: 'json' }

/* A robot raises the package's version in projects. It reads the first line of each section on its way and without one leaves the project alone,
   silently. The mark is Russian: the robot looks for these very words. */
const MARK = /^Роботу: (?:можно|можно, кроме тех, у кого `[^`]+` — .+|нельзя — .+)$/u

test('every version since the mark appeared says whether a robot may install it, the present one first', async () => {
  const text = await Bun.file(join(import.meta.dir, '../../CHANGELOG.md')).text()
  const sections = [...text.matchAll(/^## (?<version>\S+)\n\n(?<first>.*)$/gmu)].map(({ groups }) => ({ ...groups }))
  expect(sections[0]?.version).toBe(manifest.version)
  const marked = sections.slice(0, sections.findIndex(({ version }) => version === '3.8.0') + 1)
  expect(marked.filter(({ first }) => !MARK.test(first ?? ''))).toEqual([])
})
