/* Страница теста: приложение на Vue и vue-router, собранное из частей пакета так, как их собирает проект. */

import { ofetch } from 'ofetch'
import { createApp, defineComponent, h, onMounted, ref, shallowRef } from 'vue'
import { createRouter, createWebHistory, RouterView, useRoute, useRouter } from 'vue-router'

import {
  type FilterDefinition,
  useFilters,
  useInfiniteRows,
  useListAddress,
  useListScroll,
} from '../../src/tables/index.ts'

Reflect.set(globalThis, '$fetch', ofetch.create({}))

const definitions: FilterDefinition[] = [
  {
    key: 'status',
    label: 'Статус',
    type: 'select',
    options: [
      { label: 'Открыта', value: 'open' },
      { label: 'Готова', value: 'done' },
    ],
  },
]

const Items = defineComponent({
  setup() {
    const route = useRoute()
    const router = useRouter()
    const filters = useFilters(definitions, { route })
    const address = useListAddress({ route, router, filters, defaultSort: { by: 'id', order: 'asc' } })
    const rows = useInfiniteRows<{ id: number; title: string }>({
      url: '/api/items',
      query: () => ({ ...address.query.value, limit: 10 }),
    })
    const box = shallowRef<HTMLElement>()
    /* Как таблица, которую сменил блок ошибки и вернул: контейнер другой. */
    const generation = ref(0)
    const remount = () => {
      generation.value += 1
    }
    useListScroll(() => box.value, rows)
    onMounted(() => rows.refresh())
    Reflect.set(globalThis, 'kit', { filters, address, rows, router, remount })
    return () =>
      h(
        'div',
        { key: generation.value, ref: box, id: 'box', style: 'height: 300px; overflow: auto' },
        rows.rows.value.map((row) => h('div', { key: row.id, style: 'height: 20px' }, row.title)),
      )
  },
})

const Other = defineComponent({ setup: () => () => h('p', 'другая страница') })

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/items/:id', name: 'items-id', component: Items },
    { path: '/other', name: 'other', component: Other },
  ],
})

createApp({ render: () => h(RouterView) })
  .use(router)
  .mount('#app')
