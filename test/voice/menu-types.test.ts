import { expect, test } from 'bun:test'
import { join } from 'node:path'

/* A project sees the declaration, not the component: a diverged entry lets a wrong prop through or blocks passing a real one. */

const SOURCE = join(import.meta.dir, '../../src/voice')

/* The names of the members between `start` and `end`, comments aside; an optional one keeps its `?`. */
async function membersOf(file: string, start: string, end: string): Promise<string[]> {
  const text = await Bun.file(join(SOURCE, file)).text()
  const from = text.indexOf(start) + start.length
  const members = text.slice(from, text.indexOf(end, from)).replaceAll(/\/\*.*?\*\//gsu, '')
  return Array.from(members.matchAll(/^\s*(?<name>\w+\??):/gmu), ({ groups }) => groups!.name!)
}

test('the declaration of the menu has the props of the component', async () => {
  const [component, declaration] = await Promise.all([
    membersOf('menu.vue', 'defineProps<{', '\n}>()'),
    membersOf('menu.d.vue.ts', '$props: {', '} & VNodeProps'),
  ])
  expect(component).toEqual(['collapsed?', 'pages', 'attach?', 'feed?'])
  expect(declaration).toEqual(component)
})
