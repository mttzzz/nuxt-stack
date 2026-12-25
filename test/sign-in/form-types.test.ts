import { expect, test } from 'bun:test'
import { join } from 'node:path'

/* A project sees the declaration, not the component: a diverged entry lets a wrong prop through or
   blocks passing a real one. */

const SOURCE = join(import.meta.dir, '../../src/sign-in')
const [component, declaration] = await Promise.all(
  ['form.vue', 'form.d.vue.ts'].map((name) => Bun.file(join(SOURCE, name)).text()),
)

const between = (text: string, start: string, end: string): string => {
  const from = text.indexOf(start) + start.length
  return text
    .slice(from, text.indexOf(end, from))
    .replaceAll(/\/\*.*?\*\//gsu, '')
    .replaceAll(/\s+/gu, ' ')
    .trim()
}
const names = (text: string, pattern: RegExp): string[] =>
  [...text.matchAll(pattern)].map(({ groups }) => groups!.name!).toSorted()

test('пропсы объявления — те же, что у компонента', () => {
  const props = between(component!, 'defineProps<{', '\n}>()')
  expect(props).toContain('verify: (email: string')
  expect(between(declaration!, 'interface SignInFormProps {', '\n}')).toBe(props)
})

test('слоты — тоже', () => {
  const slots = names(component!, /<slot name="(?<name>\w+)"/gu)
  expect(slots).toEqual(['backdrop', 'footer', 'logo'])
  expect(names(between(declaration!, '$slots: {', '\n  }'), /(?<name>\w+)\?:/gu)).toEqual(slots)
})
