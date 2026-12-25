/* Компонентный тест проекта: вместо Nuxt UI — свои заглушки, вместо роутера — один `replace`, раскладки нет. */
import { expect, test } from 'bun:test'

import { type AddressQuery, type RouteLike, useList } from '@mttzzz/nuxt-stack/tables'
import DataTable from '@mttzzz/nuxt-stack/tables/data-table'
import { mockNuxtRuntime } from '@mttzzz/nuxt-stack/test/component'
import { createApp, defineComponent, h, shallowReactive } from 'vue'

async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 5000
  while (!done()) {
    if (Date.now() > deadline) throw new Error('не дождались')
    await Bun.sleep(5)
  }
}

test('отказ и строки после «Повторить»', async () => {
  let isDown = true
  mockNuxtRuntime({
    useAppConfig: () => ({ ui: { icons: {} } }),
    $fetch: async () => {
      if (isDown) throw Object.assign(new Error('500'), { statusCode: 500, data: { message: 'Заказы недоступны' } })
      return { data: [{ id: 1 }, { id: 2 }], nextCursor: null, totalItems: 2 }
    },
  })
  const route = shallowReactive<RouteLike>({ name: 'orders', path: '/orders', query: {} })
  const router = { replace: ({ query }: { query: AddressQuery }) => Object.assign(route, { query }) }

  const Page = defineComponent(() => {
    const list = useList<{ id: number }>({ route, router, url: '/api/orders', defaultSort: { by: 'id', order: 'asc' } })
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
  await until(() => host.querySelector('h2')?.textContent === 'Не удалось загрузить')
  isDown = false
  host.querySelector('button')!.click()
  await until(() => host.querySelectorAll('p').length === 2)
  expect(host.textContent).toContain('Всего 2')
  app.unmount()
})
