import { type QueryClient, VUE_QUERY_CLIENT } from '@tanstack/vue-query'
import { getCurrentInstance, inject, onBeforeUnmount, onMounted, ref } from 'vue'

import { type ReadTrouble, readTrouble } from './trouble.ts'

/* Страница успевает сказать о сбое сама, а полоска — заметить, что чтение ожило. Часы идут, только пока есть упавшее чтение. */
const LOOK_MS = 1000

/* Шапок на странице бывает две (список и карточка), а сбой один: говорит первая из видимых. */
const hosts = new Set<() => boolean>()

function timeOf(at: number): string {
  const date = new Date(at)
  const time = date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
  if (date.toDateString() === new Date().toDateString()) return time
  return `${date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}, ${time}`
}

/** Что сказать полоске `notice.vue` и что делает её кнопка. */
export function useReadNotice() {
  const client = inject<QueryClient | undefined>(VUE_QUERY_CLIENT, undefined)
  const instance = getCurrentInstance()
  const title = ref<string>()
  const isMissing = ref(false)
  const isRetrying = ref(false)

  let trouble: ReadTrouble | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let unsubscribe: (() => void) | undefined

  function isVisible(): boolean {
    const element: unknown = instance?.proxy?.$el
    return element instanceof Node && (element.parentElement?.getClientRects().length ?? 0) > 0
  }

  function look(): void {
    clearTimeout(timer)
    timer = undefined
    /* Кнопку нажали: до ответа полоска стоит как есть. */
    if (client === undefined || isRetrying.value) return
    trouble = readTrouble(client)
    if (trouble === undefined || [...hosts].find((isShown) => isShown()) !== isVisible) {
      title.value = undefined
    } else {
      const { staleSince } = trouble
      isMissing.value = staleSince === undefined
      title.value =
        staleSince === undefined ? 'Не удалось загрузить данные' : `Данные не обновляются с ${timeOf(staleSince)}`
    }
    if (trouble !== undefined) lookLater()
  }
  function lookLater(): void {
    timer ??= setTimeout(look, LOOK_MS)
  }

  async function retry(): Promise<void> {
    const failed = new Set<object>(trouble?.queries)
    isRetrying.value = true
    await client?.refetchQueries({ predicate: (query) => failed.has(query) })
    isRetrying.value = false
    if (unsubscribe !== undefined) look()
  }

  onMounted(() => {
    if (client === undefined) return
    hosts.add(isVisible)
    unsubscribe = client.getQueryCache().subscribe(({ query }) => {
      if (query.state.status === 'error') lookLater()
    })
    lookLater()
  })
  onBeforeUnmount(() => {
    hosts.delete(isVisible)
    unsubscribe?.()
    unsubscribe = undefined
    clearTimeout(timer)
  })

  return { title, isMissing, isRetrying, retry }
}
