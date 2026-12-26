<script setup lang="ts">
/* THE CARD «ЧТО НОВОГО»: the newest entries beside the menu, one line each; a whole entry is read in the feed. */

import { useAppConfig } from 'nuxt/app'

import { UButton, UIcon, ULink, USeparator } from '#components'

import { ListIcon } from '../icons.ts'
import { isNewsUnseen, newsAddress } from './client.ts'
import { dayWords } from './dates.ts'
import { useSlow } from './slow.ts'
import type { NewsCard } from './types.ts'

const { isLoading } = defineProps<{
  entries: readonly NewsCard[]
  seen: string | null
  total: number
  feed: string
  isLoading: boolean
  isFailed: boolean
}>()
/* `pick`: a link of the card was chosen. */
const emit = defineEmits<{ pick: []; retry: [] }>()

const { icons } = useAppConfig().ui
const isSlow = useSlow(() => isLoading)
</script>

<template>
  <div
    class="flex max-h-(--reka-popover-content-available-height) w-80 max-w-[calc(100vw-1rem)] flex-col overflow-y-auto p-1.5"
    data-nuxt-stack-voice-card
  >
    <h2 class="px-2.5 pt-2 pb-1 text-xs font-semibold tracking-wide text-muted uppercase">Что нового</h2>
    <p
      v-if="isLoading"
      class="px-2.5 py-2 text-sm text-muted"
      role="status"
    >
      {{ isSlow ? 'Сервер не отвечает дольше обычного, новости ещё грузятся' : 'Загружаю…' }}
    </p>
    <div
      v-else-if="isFailed"
      class="flex items-center justify-between gap-3 px-2.5 py-2 text-sm text-error"
      role="alert"
    >
      Не удалось загрузить новости
      <UButton
        label="Повторить"
        color="neutral"
        variant="outline"
        size="xs"
        @click="emit('retry')"
      />
    </div>
    <p
      v-else-if="entries.length === 0"
      class="px-2.5 py-2 text-sm text-muted"
    >
      Пока новостей нет
    </p>
    <ul
      v-else
      class="flex flex-col gap-0.5"
    >
      <li
        v-for="entry in entries"
        :key="entry.version"
      >
        <!-- The dot of an unread entry has a column of its own, its words stand under its title; a read one has no such column. -->
        <ULink
          :to="entry.to ?? newsAddress(feed, entry.version)"
          raw
          class="flex items-start gap-1.5 rounded-md px-2.5 py-2 hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary"
          @click="emit('pick')"
        >
          <span
            v-if="isNewsUnseen(entry, seen)"
            class="mt-1.75 size-1.5 shrink-0 rounded-full bg-primary"
            data-voice-unseen
          >
            <span class="sr-only">Новое:</span>
          </span>
          <span class="min-w-0 flex-1">
            <span class="flex items-start justify-between gap-3">
              <span
                class="min-w-0 text-sm font-semibold wrap-anywhere text-highlighted"
                data-voice-title
              >
                {{ entry.title }}
              </span>
              <span class="shrink-0 pt-0.5 text-xs text-muted tabular-nums">{{ dayWords(entry.date) }}</span>
            </span>
            <span
              class="mt-0.5 block text-[13px] leading-snug wrap-anywhere text-muted"
              data-voice-line-text
            >
              {{ entry.line }}
            </span>
            <span
              v-if="entry.to"
              class="mt-1 flex items-center gap-1 text-xs text-primary not-dark:text-primary-700"
              data-voice-try
            >
              {{ entry.try ?? 'Попробовать' }}
              <UIcon
                :name="icons.arrowRight"
                class="size-3.5 shrink-0"
              />
            </span>
          </span>
        </ULink>
      </li>
    </ul>
    <USeparator class="my-1.5" />
    <ULink
      :to="feed"
      raw
      class="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm text-default hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary"
      @click="emit('pick')"
    >
      <UIcon
        :name="ListIcon"
        class="size-4 shrink-0 text-muted"
      />
      Все обновления
      <span class="ms-auto text-xs text-muted tabular-nums">{{ total }}</span>
    </ULink>
  </div>
</template>
