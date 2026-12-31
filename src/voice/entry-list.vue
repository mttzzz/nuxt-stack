<script setup lang="ts">
/* THE ENTRIES OF THE FEED TO CHOOSE ONE FROM, with search. The newest come first and further ones by scrolling; a search reads the rest of
   the feed, as the server does not search it. It stands in a window, where the strip over the page is not seen: every failed read is said
   here. */

import { useAppConfig } from 'nuxt/app'
import { computed, shallowRef, useTemplateRef, watch } from 'vue'

import { UAlert, UIcon, UInput } from '#components'

import { createFailureText } from '../errors/index.ts'
import { hasKeys } from '../has-keys.ts'
import { useReachEnd, useVoiceNews } from './data.ts'
import { dayWords } from './dates.ts'
import { SearchIcon } from './icons.ts'
import type { NewsEntry } from './types.ts'

const emit = defineEmits<{ pick: [entry: NewsEntry] }>()

const { icons } = useAppConfig().ui
const news = useVoiceNews()
const failureText = createFailureText()
const search = shallowRef('')

const fold = (text: string): string => text.toLocaleLowerCase('ru').replaceAll('ё', 'е')
const words = computed(() => fold(search.value).split(/\s+/u).filter(Boolean))
const all = computed(() => news.data.value?.pages.flatMap(({ data }) => data) ?? [])
const found = computed(() =>
  all.value.filter(({ title, line, date, version }) => {
    const text = fold(`${title} ${line} ${dayWords(date)} ${version}`)
    return words.value.every((word) => text.includes(word))
  }),
)
const refusal = computed(() =>
  news.error.value
    ? failureText(news.error.value, { isWrite: false, fallback: 'Не удалось загрузить обновления' })
    : undefined,
)

watch(
  [words, () => news.hasNextPage.value, () => news.isFetching.value, () => news.isError.value],
  ([sought, hasMore, isFetching, isError]) => {
    if (sought.length && hasMore && !isFetching && !isError) void news.fetchNextPage({ cancelRefetch: false })
  },
)
const end = useTemplateRef<HTMLElement>('end')
useReachEnd(() => end.value, news)

const retry = (): unknown => (news.isFetchNextPageError.value ? news.fetchNextPage() : news.refetch())
</script>

<template>
  <div class="flex flex-col gap-3">
    <UInput
      v-model="search"
      :icon="SearchIcon"
      placeholder="Поиск по обновлениям"
      aria-label="Поиск по обновлениям"
      :autofocus="hasKeys()"
      class="w-full"
    />
    <ul
      v-if="found.length"
      class="flex flex-col gap-1"
      aria-label="Обновления"
    >
      <li
        v-for="entry in found"
        :key="entry.version"
      >
        <button
          type="button"
          class="border-default hover:bg-elevated/60 focus-visible:outline-primary w-full cursor-pointer rounded-md border px-3 py-2 text-start focus-visible:outline-2"
          :data-voice-entry="entry.version"
          @click="emit('pick', entry)"
        >
          <span class="flex items-baseline justify-between gap-3">
            <span class="text-highlighted min-w-0 text-sm font-medium wrap-anywhere">{{ entry.title }}</span>
            <span class="text-muted shrink-0 text-xs">{{ dayWords(entry.date) }}</span>
          </span>
          <span class="text-muted mt-0.5 block text-xs wrap-anywhere">{{ entry.line }}</span>
        </button>
      </li>
    </ul>
    <p
      v-else-if="news.data.value && !news.hasNextPage.value"
      role="status"
      class="text-muted py-4 text-center text-sm"
    >
      {{ words.length ? 'Ничего не нашлось' : 'Обновлений пока нет' }}
    </p>
    <UAlert
      v-if="refusal"
      color="error"
      variant="subtle"
      :title="refusal"
      :actions="[{ label: 'Повторить', color: 'neutral', variant: 'outline', onClick: retry }]"
    />
    <div
      v-else-if="!news.data.value || news.hasNextPage.value"
      ref="end"
      role="status"
      class="text-muted flex min-h-8 items-center justify-center gap-2 text-sm"
    >
      <template v-if="news.isFetching.value">
        <UIcon
          :name="icons.loading"
          class="size-4 animate-spin"
        />
        {{ words.length ? 'Ищем дальше…' : 'Загружаем…' }}
      </template>
    </div>
  </div>
</template>
