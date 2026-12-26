<script setup lang="ts">
/* ONE MESSAGE «что неудобно» with its correspondence: in the panel of its author and in the list of those who answer, which puts its buttons
   into the slot. */

import { useAppConfig } from 'nuxt/app'
import { computed } from 'vue'

import { UBadge, UButton, UIcon, ULink } from '#components'

import { FileIcon, ImageIcon, SparklesIcon } from '../icons.ts'
import { newsAddress } from './client.ts'
import { dayWords, momentWords } from './dates.ts'
import type { VoiceMessage, VoiceState } from './types.ts'

const {
  message,
  team = undefined,
  author = undefined,
  inbox = false,
  feed = '/updates',
} = defineProps<{
  message: VoiceMessage
  /** The name the replies of the team are signed with: `VoiceSummary.team`. */
  team?: string | undefined
  /** The signature of the person's own replies: «Вы» to the author, their name to those who answer. */
  author?: string | null | undefined
  /** As those who answer see it: «Новое» instead of «Отправлено», no marks of replies the author has not opened. */
  inbox?: boolean
  /** The address of the feed: the entry that fulfilled the message is opened there. */
  feed?: string
}>()
defineSlots<{ default?: () => unknown }>()

const { icons } = useAppConfig().ui

/* The blue and the brand colour of a light page are too pale for small words. */
const STATES = {
  open: { label: 'Отправлено', color: 'neutral', class: '' },
  taken: { label: 'В работе', color: 'info', class: 'not-dark:text-info-700' },
  answered: { label: 'Ответили', color: 'primary', class: 'not-dark:text-primary-700' },
  done: { label: 'Готово', color: 'success', class: '' },
} as const satisfies Record<VoiceState, object>
const state = computed(() =>
  inbox && message.state === 'open'
    ? ({ label: 'Новое', color: 'info', class: 'not-dark:text-info-700' } as const)
    : STATES[message.state],
)
const stamp = computed(() => momentWords(message.at))
</script>

<template>
  <article
    class="rounded-lg border border-default p-3"
    :data-voice-message="message.id"
    :aria-label="`Сообщение ${stamp}`"
  >
    <div class="flex items-center justify-between gap-2 text-xs text-muted">
      <span class="min-w-0 truncate">{{ stamp }} · {{ message.page }}</span>
      <UBadge
        :label="state.label"
        :color="state.color"
        :class="['shrink-0', state.class]"
        variant="subtle"
        size="sm"
      />
    </div>
    <p class="mt-1.5 text-sm wrap-anywhere whitespace-pre-line text-highlighted">{{ message.text }}</p>
    <ul
      v-if="message.files.length"
      class="mt-2 flex flex-wrap gap-1.5"
      aria-label="Файлы"
    >
      <li
        v-for="file in message.files"
        :key="file.url"
        class="max-w-full min-w-0"
      >
        <UButton
          :to="file.url"
          external
          target="_blank"
          color="neutral"
          variant="soft"
          size="xs"
          class="max-w-full"
          :ui="{ label: 'text-clip whitespace-normal wrap-anywhere text-start' }"
          :icon="file.type.startsWith('image/') ? ImageIcon : FileIcon"
          :label="file.name"
        />
      </li>
    </ul>
    <ul
      v-if="message.replies.length"
      class="mt-2 flex flex-col gap-2"
    >
      <li
        v-for="reply in message.replies"
        :key="reply.id"
        class="rounded-md bg-elevated/60 px-2.5 py-2"
        :data-voice-unread="!inbox && reply.isUnread ? reply.id : undefined"
      >
        <p class="flex items-center gap-2 text-xs text-toned">
          <span class="min-w-0 truncate">
            {{ reply.from === 'team' ? (team ?? 'Команда портала') : (author ?? 'Вы') }} · {{ momentWords(reply.at) }}
          </span>
          <span
            v-if="!inbox && reply.isUnread"
            class="ms-auto size-1.5 shrink-0 rounded-full bg-primary"
          >
            <span class="sr-only">не прочитано</span>
          </span>
        </p>
        <p
          v-if="reply.text"
          class="mt-0.5 text-sm wrap-anywhere whitespace-pre-line text-default"
        >
          {{ reply.text }}
        </p>
        <ULink
          v-if="reply.news"
          :to="newsAddress(feed, reply.news.version)"
          raw
          class="mt-1 flex items-start gap-1 rounded-sm text-xs text-primary not-dark:text-primary-700 hover:underline focus-visible:outline-2 focus-visible:outline-primary"
        >
          <UIcon
            :name="SparklesIcon"
            class="mt-px size-3.5 shrink-0"
          />
          <span class="min-w-0 wrap-anywhere">{{ reply.news.title }} · {{ dayWords(reply.news.date) }}</span>
          <UIcon
            :name="icons.arrowRight"
            class="mt-px size-3.5 shrink-0"
          />
        </ULink>
      </li>
    </ul>
    <slot />
  </article>
</template>
