import { expect, test } from 'bun:test'
import { join } from 'node:path'

/* Проект видит объявление, а не сам компонент: проп, которого в одном из них нет, до человека не дойдёт. */
test('пропсы объявления — те же, что у компонента', async () => {
  const names = async (file: string, start: string): Promise<string[]> => {
    const text = await Bun.file(join(import.meta.dir, '../../src/tables', file)).text()
    const block = text.slice(text.indexOf(start), text.indexOf('\n}', text.indexOf(start)))
    return [...block.matchAll(/^ {2}(?<name>\w+\??):/gmu)].map(({ groups }) => groups!.name!)
  }
  expect(await names('filter-bar.vue', 'defineProps<{')).toEqual(['filters', 'presetAs?', 'canAdd?'])
  expect(await names('filter-bar.d.vue.ts', 'interface FilterBarProps')).toEqual(['filters', 'presetAs?', 'canAdd?'])
})
