import { expect, test } from 'bun:test'
import { join } from 'node:path'

/* A project sees the declaration, not the component itself: a prop missing from one of them will not reach the user. */
test('пропсы объявления — те же, что у компонента', async () => {
  const names = async (file: string, start: string): Promise<string[]> => {
    const text = await Bun.file(join(import.meta.dir, '../../src/tables', file)).text()
    const block = text.slice(text.indexOf(start), text.indexOf('\n}', text.indexOf(start)))
    return [...block.matchAll(/^ {2}(?<name>\w+\??):/gmu)].map(({ groups }) => groups!.name!)
  }
  expect(await names('filter-bar.vue', 'defineProps<{')).toEqual(['filters', 'presetAs?', 'zone?', 'canAdd?'])
  expect(await names('filter-bar.d.vue.ts', 'interface FilterBarProps')).toEqual([
    'filters',
    'presetAs?',
    'zone?',
    'canAdd?',
  ])
})
