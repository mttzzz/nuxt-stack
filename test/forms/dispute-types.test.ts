import { expect, test } from 'bun:test'
import { join } from 'node:path'

/* Проект видит объявление, а не сам компонент: проп, которого в одном из них нет, до человека не дойдёт. */
test('пропсы объявления — те же, что у компонента', async () => {
  const names = async (file: string, start: string): Promise<string[]> => {
    const text = await Bun.file(join(import.meta.dir, '../../src/forms', file)).text()
    const block = text.slice(text.indexOf(start), text.indexOf('\n}', text.indexOf(start)))
    return [...block.matchAll(/^ {2}(?<name>\w+\??):/gmu)].map(({ groups }) => groups!.name!)
  }
  expect(await names('dispute.vue', 'defineProps<{')).toEqual(['form', 'name', 'text?'])
  expect(await names('dispute.d.vue.ts', 'interface EditDisputeProps')).toEqual(['form', 'name', 'text?'])
})
