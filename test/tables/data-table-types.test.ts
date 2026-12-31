import { expect, test } from 'bun:test'
import { join } from 'node:path'

/* A project sees the declaration, not the component: a prop missing from either never reaches a person. */
test('the declaration has the same props as the component', async () => {
  const names = async (file: string, start: string): Promise<string[]> => {
    const text = await Bun.file(join(import.meta.dir, '../../src/tables', file)).text()
    const block = text.slice(text.indexOf(start), text.indexOf('\n}', text.indexOf(start)))
    return [...block.matchAll(/^ {2}(?<name>\w+\??):/gmu)].map(({ groups }) => groups!.name!)
  }
  const own = ['list', 'columns', 'caption?', 'empty?', 'to?', 'onOpen?', 'columnPinning?']
  expect(await names('data-table.vue', 'defineProps<{')).toEqual(own)
  /* The component declares `selected` with `defineModel`. */
  expect(await names('data-table.d.vue.ts', 'interface DataTableProps')).toEqual([...own, 'selected?'])
})
