<script setup lang="ts">
/* ONE MESSAGE «что неудобно» with its correspondence, in the list of those who answer, which puts its buttons into the slot. */

import { useAppConfig } from 'nuxt/app'
import { computed } from 'vue'

import { UBadge, UIcon, ULink } from '#components'

import { OWN_PATH } from '../access/own-path.ts'
import { SparklesIcon } from '../icons.ts'
import { quoteWords } from './chat.ts'
import { newsAddress } from './client.ts'
import { dayWords, momentWords } from './dates.ts'
import SentFiles from './sent-files.vue'
import type { VoiceMessage, VoiceReply, VoiceState } from './types.ts'

const {
  message,
  team = undefined,
  author = undefined,
  feed = '/updates',
} = defineProps<{
  message: VoiceMessage
  /** The name the replies of the team are signed with: `VoiceSummary.team`. */
  team?: string | undefined
  /** The name of the person, under their own replies. */
  author?: string | null | undefined
  /** The address of the feed: the entry that fulfilled the message is opened there. */
  feed?: string
}>()
defineSlots<{ default?: () => unknown }>()

const { icons } = useAppConfig().ui

/* The blue and the brand colour of a light page are too pale for small words. */
const STATES = {
  open: { label: 'Новое', color: 'info', class: 'not-dark:text-info-700' },
  taken: { label: 'В работе', color: 'info', class: 'not-dark:text-info-700' },
  answered: { label: 'Ответили', color: 'primary', class: 'not-dark:text-primary-700' },
  done: { label: 'Готово', color: 'success', class: '' },
} as const satisfies Record<VoiceState, object>
const state = computed(() => STATES[message.state])
const stamp = computed(() => momentWords(message.at))

/* What a reply answers, when the person chose it; `0` is the message itself. */
function quoteOf({ quoted }: VoiceReply): string | undefined {
  const source = quoted === 0 ? { ...message, news: undefined } : message.replies.find(({ id }) => id === quoted)
  return source && quoteWords(source)
}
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
    <p
      v-if="message.text"
      class="mt-1.5 text-sm wrap-anywhere whitespace-pre-line text-highlighted"
    >
      {{ message.text }}
    </p>
    <SentFiles
      :files="message.files"
      :at="message.at"
      class="mt-2"
    />
    <ul
      v-if="message.replies.length"
      class="mt-2 flex flex-col gap-2"
    >
      <li
        v-for="reply in message.replies"
        :key="reply.id"
        class="rounded-md bg-elevated/60 px-2.5 py-2"
      >
        <p class="truncate text-xs text-toned">
          {{ reply.from === 'team' ? (team ?? 'Команда портала') : (author ?? 'Автор') }} · {{ momentWords(reply.at) }}
          <template v-if="reply.page">
            ·
            <ULink
              v-if="reply.path && OWN_PATH.test(reply.path)"
              :to="reply.path"
              raw
              class="rounded-sm underline underline-offset-2 hover:text-default focus-visible:outline-2 focus-visible:outline-primary"
              >{{ reply.page }}</ULink
            >
            <template v-else>{{ reply.page }}</template>
          </template>
        </p>
        <p
          v-if="quoteOf(reply)"
          class="mt-1 truncate border-s-2 border-accented ps-2 text-xs text-muted"
        >
          {{ quoteOf(reply) }}
        </p>
        <p
          v-if="reply.text"
          class="mt-0.5 text-sm wrap-anywhere whitespace-pre-line text-default"
        >
          {{ reply.text }}
        </p>
        <SentFiles
          :files="reply.files"
          :at="reply.at"
          class="mt-1.5"
        />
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
