/* A component test of a project: its own stubs instead of Nuxt UI, a lone `replace` instead of a router, no layout. */
import { expect, test } from 'bun:test'

import { type AddressQuery, type List, type RouteLike, useList } from '@mttzzz/nuxt-stack/tables'
import DataTable from '@mttzzz/nuxt-stack/tables/data-table'
import { mockNuxtRuntime } from '@mttzzz/nuxt-stack/test/component'
import { createApp, defineComponent, h, nextTick, shallowReactive } from 'vue'

async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 5000
  while (!done()) {
    if (Date.now() > deadline) throw new Error('timed out waiting')
    await Bun.sleep(5)
  }
}

test('an outage gets no words, a refusal is named, and «Повторить» brings the rows', async () => {
  let status = 500
  mockNuxtRuntime({
    useAppConfig: () => ({ ui: { icons: {} } }),
    $fetch: async () => {
      if (status !== 200) {
        throw Object.assign(new Error('refused'), { statusCode: status, data: { message: 'Заказы недоступны' } })
      }
      return { data: [{ id: 1 }, { id: 2 }], nextCursor: null, totalItems: 2 }
    },
  })
  const route = shallowReactive<RouteLike>({ name: 'orders', path: '/orders', query: {} })
  const router = { replace: ({ query }: { query: AddressQuery }) => Object.assign(route, { query }) }

  let list!: List<{ id: number }>
  const Page = defineComponent(() => {
    list = useList<{ id: number }>({ route, router, url: '/api/orders', defaultSort: { by: 'id', order: 'asc' } })
    return () => h(DataTable, { list, columns: [{ accessorKey: 'id', header: 'Номер' }] })
  })
  const Table = defineComponent({
    props: ['data'],
    setup:
      (props, { slots }) =>
      () =>
        h('div', props.data.length === 0 ? slots.empty?.() : props.data.map(({ id }) => h('p', `Заказ ${id}`))),
  })
  const Empty = defineComponent({
    props: ['title', 'actions'],
    setup: (props) => () => [
      h('h2', props.title),
      props.actions?.map((action) => h('button', { onClick: action.onClick }, action.label)),
    ],
  })

  const host = document.createElement('div')
  const app = createApp(Page)
  app.component('UTable', Table)
  app.component('UEmpty', Empty)
  app.mount(host)
  await until(() => list.status.value === 'error')
  await nextTick()
  /* A stubbed `UTable` that ignores `loading` asks for the words of an empty list: there are none during an outage. */
  expect([host.querySelector('h2'), host.textContent]).toEqual([null, ''])
  status = 422
  void list.retry()
  await until(() => host.querySelector('h2')?.textContent === 'Не удалось загрузить')
  status = 200
  host.querySelector('button')!.click()
  await until(() => host.querySelectorAll('p').length === 2)
  expect(host.textContent).toContain('Всего 2')
  app.unmount()
})
