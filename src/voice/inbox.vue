<script setup lang="ts">
/* «СООБЩЕНИЯ ЛЮДЕЙ» for those who answer: the project keeps its route (behind the `answers` ability), header and title and puts this on the
   page. The tab and the search live in the address; further messages come as the person scrolls. */

import { type InfiniteData, useQueryClient } from '@tanstack/vue-query'
import { useAppConfig, useRoute, useRouter } from 'nuxt/app'
import { computed, onScopeDispose, shallowRef, useTemplateRef, watch } from 'vue'

import { UAlert, UEmpty, UIcon, UInput, USkeleton, UTabs } from '#components'

import { createFailureText, isOutage } from '../errors/index.ts'
import { SayIcon } from '../icons.ts'
import { readAfterWrite } from '../query/index.ts'
import { useRealtimeState } from '../realtime/client/state.ts'
import { useVoiceSummary, voiceKeys } from './client.ts'
import { readInboxMessage, useReachEnd, useVoiceInbox } from './data.ts'
import { SearchIcon } from './icons.ts'
import InboxItem from './inbox-item.vue'
import type { InboxMessage, InboxPage, VoiceState } from './types.ts'

const { feed = '/updates' } = defineProps<{
  /** The route of the feed: the entry that fulfilled a message opens there. */
  feed?: string
}>()

const SEARCH_PAUSE_MS = 300
const STATES = ['open', 'taken', 'answered', 'done', 'all'] as const
type Tab = (typeof STATES)[number]
const LABELS: Record<Tab, string> = {
  open: 'Новые',
  taken: 'В работе',
  answered: 'Отвечено',
  done: 'Готово',
  all: 'Все',
}
const EMPTY: Record<Tab, string> = {
  open: 'Новых сообщений нет',
  taken: 'В работе ничего нет',
  answered: 'Отвеченных нет',
  done: 'Готового пока нет',
  all: 'Сообщений пока нет',
}

const { icons } = useAppConfig().ui
const route = useRoute()
const router = useRouter()
const client = useQueryClient()
const summary = useVoiceSummary()
const failureText = createFailureText()

/* THE ADDRESS */
const tab = computed((): Tab => STATES.find((state) => state === route.query.state) ?? 'open')
const search = computed(() => (typeof route.query.q === 'string' ? route.query.q.trim() : ''))
const go = (query: Record<string, string | undefined>): unknown =>
  router.replace({ query: { ...route.query, ...query } })

const typed = shallowRef(search.value)
let pause: ReturnType<typeof setTimeout> | undefined
watch(typed, (value) => {
  clearTimeout(pause)
  if (value.trim() !== search.value)
    pause = setTimeout(() => void go({ q: value.trim() || undefined }), SEARCH_PAUSE_MS)
})
/* Back and forward in the history. */
watch(search, (value) => {
  if (value !== typed.value.trim()) typed.value = value
})
onScopeDispose(() => clearTimeout(pause))

const choose = (value: unknown): unknown => go({ state: value === 'open' ? undefined : String(value) })

/* THE LIST */
const inbox = useVoiceInbox(() => ({ state: tab.value satisfies VoiceState | 'all', search: search.value }))
const counts = shallowRef<InboxPage['counts']>()
watch(
  () => inbox.data.value?.pages[0]?.counts,
  (value) => {
    /* Kept while another tab is being read: the numbers must not blink. */
    if (value) counts.value = value
  },
  { immediate: true },
)
const tabs = computed(() =>
  STATES.filter((state) => state !== 'answered' || tab.value === state || (counts.value?.answered ?? 0) > 0).map(
    (state) => ({
      value: state,
      label: counts.value ? `${LABELS[state]} · ${String(counts.value[state])}` : LABELS[state],
    }),
  ),
)

/* What the person has acted on stays in front of them until they leave the tab, though it belongs to another one now. */
const acted = shallowRef<ReadonlyMap<number, InboxMessage>>(new Map())
watch([tab, search], () => (acted.value = new Map()))
const listed = computed(() => inbox.data.value?.pages.flatMap(({ data }) => data))
const rows = computed(() => {
  if (!listed.value) return undefined
  const known = new Set(listed.value.map(({ id }) => id))
  const kept = [...acted.value.values()].filter(({ id }) => !known.has(id))
  return kept.length ? [...listed.value, ...kept].toSorted((one, other) => other.id - one.id) : listed.value
})

function keep(message: InboxMessage): void {
  acted.value = new Map(acted.value).set(message.id, message)
}
/* The list has been read again because something has changed: what is kept beside it is read by itself, a transcript may have come. */
const realtime = useRealtimeState()
watch(inbox.dataUpdatedAt, async () => {
  if (realtime.value.is !== 'live') return
  const known = new Set(listed.value?.map(({ id }) => id))
  const kept = [...acted.value.keys()].filter((id) => !known.has(id))
  await Promise.all(
    kept.map(async (id) => {
      const now = await readInboxMessage(id).catch(() => undefined)
      if (now && acted.value.has(id)) keep(now)
    }),
  )
})
function changed(message: InboxMessage): void {
  keep(message)
  /* Another tab read before the write would show the message where it no longer is. */
  client.removeQueries({ queryKey: voiceKeys.inbox, type: 'inactive' })
  client.setQueriesData<InfiniteData<InboxPage>>(
    { queryKey: voiceKeys.inbox },
    (cached) =>
      cached && {
        ...cached,
        pages: cached.pages.map((page) => ({
          ...page,
          data: page.data.map((row) => (row.id === message.id ? message : row)),
        })),
      },
  )
  /* The numbers of the tabs and of the menu. */
  void readAfterWrite(client, voiceKeys.inbox)
  void client.invalidateQueries({ queryKey: voiceKeys.summary, exact: true })
}

const refusal = computed(() => {
  const error = inbox.error.value
  if (!error || isOutage(error)) return undefined
  return failureText(error, { isWrite: false, fallback: 'Не удалось загрузить сообщения' })
})
const retry = (): unknown => (inbox.isFetchNextPageError.value ? inbox.fetchNextPage() : inbox.refetch())

const end = useTemplateRef<HTMLElement>('end')
useReachEnd(() => end.value, inbox)
</script>

<template>
  <div
    class="flex max-w-3xl flex-col gap-3"
    data-voice-inbox
  >
    <UInput
      v-model="typed"
      :icon="SearchIcon"
      type="search"
      placeholder="Поиск по сообщениям"
      aria-label="Поиск по сообщениям"
      class="w-full sm:w-72"
    />
    <UTabs
      :model-value="tab"
      :items="tabs"
      variant="link"
      class="gap-4"
      :ui="{ trigger: 'not-dark:data-[state=active]:text-primary-700' }"
      @update:model-value="choose"
    >
      <template #content>
        <div
          v-if="!rows"
          class="flex flex-col gap-4"
          aria-busy="true"
        >
          <template v-if="!refusal">
            <span class="sr-only">Загружаем сообщения</span>
            <USkeleton
              v-for="index in 3"
              :key="index"
              class="h-28 w-full"
            />
          </template>
        </div>
        <UEmpty
          v-else-if="!rows.length && !inbox.hasNextPage.value"
          variant="naked"
          :icon="SayIcon"
          :title="search ? 'Ничего не нашлось' : EMPTY[tab]"
        />
        <ul
          v-else
          class="flex flex-col gap-5"
          aria-label="Сообщения"
        >
          <InboxItem
            v-for="message in rows"
            :key="message.id"
            :message="message"
            :team="summary.data.value?.team"
            :person="summary.data.value?.person"
            :feed="feed"
            @changed="changed"
            @writing="keep"
          />
        </ul>

        <UAlert
          v-if="refusal"
          color="error"
          variant="subtle"
          class="mt-4"
          :title="refusal"
          :actions="[{ label: 'Повторить', color: 'neutral', variant: 'outline', onClick: retry }]"
        />
        <div
          v-if="inbox.hasNextPage.value && !refusal"
          ref="end"
          class="flex min-h-10 items-center justify-center py-4"
        >
          <template v-if="inbox.isFetchingNextPage.value">
            <UIcon
              :name="icons.loading"
              class="text-muted size-5 animate-spin"
            />
            <span class="sr-only">Загружаем ещё</span>
          </template>
        </div>
      </template>
    </UTabs>
  </div>
</template>
