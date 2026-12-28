import { expect, test } from 'bun:test'
import { join } from 'node:path'

/* Files run side by side: two with one number drop the schemas of each other, and either fails somewhere else. */
test('a number of a test database belongs to one file', async () => {
  const root = join(import.meta.dir, '..')
  const files = new Map<string, Set<string>>()
  for (const file of new Bun.Glob('**/*.ts').scanSync(root)) {
    const text = await Bun.file(join(root, file)).text()
    for (const { groups } of text.matchAll(/\bopen\w*Database\((?<number>\d+)\)/gu)) {
      const number = groups!['number']!
      files.set(number, (files.get(number) ?? new Set()).add(file))
    }
  }
  expect(files.size).toBeGreaterThan(20)
  expect(
    [...files].filter(([, own]) => own.size > 1).map(([number, own]) => `${number}: ${[...own].join(', ')}`),
  ).toEqual([])
})
