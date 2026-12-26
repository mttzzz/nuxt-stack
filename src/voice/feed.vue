<script setup lang="ts">
/* THE WHOLE FEED «Что нового»: the project keeps its route, header and title and puts this on the page. Older entries come as the person
   scrolls; an address with `#v2026-12-26-9` (or `#2026.12.26-9`) opens that entry, loading down to it. A second after the feed is shown
   the newest entry is marked seen: by then the dot in the menu has been noticed. */

import { useAppConfig, useRoute } from 'nuxt/app'
import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue'

import { UAlert, UChangelogVersion, UChangelogVersions, UEmpty, UIcon, ULink, USkeleton } from '#components'

import { createFailureText, isOutage } from '../errors/index.ts'
import { SparklesIcon } from '../icons.ts'
import VoiceBody from './body.vue'
import { newsAnchor, reachableNews, useVoiceSeen, useVoiceSummary, type VoicePage } from './client.ts'
import { useReachEnd, useVoiceNews } from './data.ts'
import { dayWords } from './dates.ts'
import { compareVersions } from './types.ts'

const { pages } = defineProps<{
  /** The pages of the portal's menu: an entry whose `to` is not among them is not shown. */
  pages: VoicePage[]
}>()

const SEEN_AFTER_MS = 1000
const HASH = /^#v?(?<year>\d{4})[.-](?<month>\d{2})[.-](?<day>\d{2})-(?<number>\d+)$/u

const { icons } = useAppConfig().ui
const route = useRoute()
const news = useVoiceNews()
const summary = useVoiceSummary()
const markSeen = useVoiceSeen()
const failureText = createFailureText()

const loaded = computed(() => news.data.value?.pages.flatMap(({ data }) => data))
const entries = computed(() => reachableNews(loaded.value ?? [], pages))
const refusal = computed(() => {
  const error = news.error.value
  if (!error || isOutage(error)) return undefined
  return failureText(error, { isWrite: false, fallback: 'Не удалось загрузить обновления' })
})

const retry = (): unknown => (news.isFetchNextPageError.value ? news.fetchNextPage() : news.refetch())

watch(
  [() => entries.value[0]?.version, () => summary.data.value !== undefined],
  ([version, isKnown]) => {
    /* Not cancelled on leaving: the feed was on the screen. */
    if (version && isKnown) setTimeout(() => void markSeen(version), SEEN_AFTER_MS)
  },
  { immediate: true },
)

const end = useTemplateRef<HTMLElement>('end')
useReachEnd(() => end.value, news)

/* THE ENTRY OF THE ADDRESS */
const root = useTemplateRef<HTMLElement>('root')
const wanted = computed(() => {
  const parts = HASH.exec(route.hash)?.groups
  return parts ? `${parts.year}.${parts.month}.${parts.day}-${parts.number}` : undefined
})
/* The version the address has been answered for: opened, or found to be absent. */
const settled = shallowRef<string>()
const isMissing = shallowRef(false)
const isSeeking = computed(() => wanted.value !== undefined && settled.value !== wanted.value && !news.isError.value)

watch(wanted, () => {
  settled.value = undefined
  isMissing.value = false
})

watch(
  [wanted, loaded, () => news.isFetching.value],
  async () => {
    const version = wanted.value
    const all = loaded.value
    if (!version || !all || settled.value === version) return
    await nextTick()
    const element = root.value?.querySelector<HTMLElement>(`#${newsAnchor(version)}`)
    if (element) {
      settled.value = version
      element.scrollIntoView({ block: 'start' })
      element.focus({ preventScroll: true })
      return
    }
    const oldest = all.at(-1)?.version
    if (news.hasNextPage.value && oldest !== undefined && compareVersions(oldest, version) > 0) {
      if (!news.isFetching.value && !news.isError.value) await news.fetchNextPage({ cancelRefetch: false })
      return
    }
    settled.value = version
    isMissing.value = true
  },
  { immediate: true, flush: 'post' },
)
</script>

<template>
  <div
    ref="root"
    data-voice-feed
  >
    <p
      v-if="isSeeking && loaded"
      role="status"
      class="text-muted mb-4 flex items-center gap-2 text-sm"
    >
      <UIcon
        :name="icons.loading"
        class="size-4 animate-spin"
      />
      Открываем запись…
    </p>
    <UAlert
      v-if="isMissing"
      color="neutral"
      variant="subtle"
      class="mb-4"
      title="Этой записи нет в ленте"
    />
    <div
      v-if="!loaded"
      class="flex max-w-2xl flex-col gap-10"
      aria-busy="true"
    >
      <template v-if="!refusal">
        <span class="sr-only">Загружаем обновления</span>
        <div
          v-for="index in 3"
          :key="index"
          class="flex flex-col gap-3"
        >
          <USkeleton class="h-4 w-24" />
          <USkeleton class="h-6 w-3/4" />
          <USkeleton class="h-16 w-full" />
        </div>
      </template>
    </div>
    <UEmpty
      v-else-if="!entries.length && !news.hasNextPage.value"
      variant="naked"
      :icon="SparklesIcon"
      title="Пока нет обновлений"
    />
    <UChangelogVersions
      v-else
      :indicator-motion="false"
    >
      <UChangelogVersion
        v-for="entry in entries"
        :id="newsAnchor(entry.version)"
        :key="entry.version"
        tabindex="-1"
        :title="entry.title"
        :date="entry.date"
        class="focus-visible:outline-primary scroll-mt-6 rounded-md focus-visible:outline-2 focus-visible:outline-offset-8"
        :ui="{ container: 'mx-0 max-w-2xl lg:ms-44' }"
      >
        <template #date>{{ dayWords(entry.date) }}</template>
        <template #body>
          <VoiceBody
            :html="entry.html"
            class="mt-2"
          />
          <ULink
            v-if="entry.to"
            :to="entry.to"
            raw
            class="text-primary not-dark:text-primary-700 focus-visible:outline-primary mt-3 inline-flex items-center gap-1 rounded-sm text-sm hover:underline focus-visible:outline-2"
          >
            {{ entry.try ?? 'Попробовать' }}
            <UIcon
              :name="icons.arrowRight"
              class="size-4 shrink-0"
            />
          </ULink>
        </template>
      </UChangelogVersion>
    </UChangelogVersions>

    <!-- Where the failed read would have put its entries: instead of the feed, or after what has come. -->
    <UAlert
      v-if="refusal"
      color="error"
      variant="subtle"
      class="mt-4"
      :title="refusal"
      :actions="[{ label: 'Повторить', color: 'neutral', variant: 'outline', onClick: retry }]"
    />
    <div
      v-if="news.hasNextPage.value && !refusal"
      ref="end"
      class="flex min-h-10 items-center justify-center py-4"
    >
      <template v-if="news.isFetchingNextPage.value">
        <UIcon
          :name="icons.loading"
          class="text-muted size-5 animate-spin"
        />
        <span class="sr-only">Загружаем ещё</span>
      </template>
    </div>
  </div>
</template>
