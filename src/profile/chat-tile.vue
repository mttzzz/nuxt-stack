<script setup lang="ts">
/* THE CHAT WITH THE TEAM, the thing people use most: the last lines of the conversation of `/voice` with what is new marked. A press
   anywhere opens the panel; what looks like a field to write in is a button too. */

import { useQuery } from '@tanstack/vue-query'
import { computed, onBeforeUnmount, shallowRef, useTemplateRef, watch } from 'vue'

import { UBadge } from '#components'
import { title, write } from '#nuxt-stack/voice/chat'

import { quoteWords } from '../voice/chat.ts'
import { openVoice, request, useVoiceSummary, voiceKeys } from '../voice/client.ts'
import { dayOf, pillWords, timeWords } from '../voice/dates.ts'
import type { VoiceMessage } from '../voice/types.ts'
import { SendArrowIcon } from './board-icons.ts'
import ProfileButton from './button.vue'
import ChatFrame from './chat-frame.vue'
import { nounOf } from './face.ts'
import { useRetry } from './use-retry.ts'

const { room = 0 } = defineProps<{ /** What its place has above its own height, px. */ room?: number | undefined }>()

const LINES = 3
/* A bubble of one line with the gap after it. */
const LINE_PX = 38
const most = computed(() => LINES + Math.floor(room / LINE_PX))

const summary = useVoiceSummary()
/* The same words the panel keeps: what is read there is read here. */
const messages = useQuery({
  queryKey: voiceKeys.messages,
  queryFn: ({ signal }) => request<VoiceMessage[]>('/api/voice/messages', { signal }),
  meta: { ownFailure: true, live: 'the chat asks by itself while it is open' },
})

/* A server that keeps silent is not waited for without a word. */
const SLOW_MS = 15_000
const isSlow = shallowRef(false)
let slow: ReturnType<typeof setTimeout> | undefined
watch(
  () => messages.isPending.value,
  (isPending) => {
    clearTimeout(slow)
    isSlow.value = false
    if (isPending) slow = setTimeout(() => (isSlow.value = true), SLOW_MS)
  },
  { immediate: true },
)
onBeforeUnmount(() => clearTimeout(slow))
const isLost = computed(() => !messages.data.value && (messages.isError.value || isSlow.value))
const opener = useTemplateRef<HTMLButtonElement>('opener')
const LOST = { text: 'Не получается загрузить переписку', retry: () => messages.refetch() }
const { failure, isRetrying, retry } = useRetry({
  failure: () => (isLost.value ? LOST : undefined),
  isWaiting: () => messages.isPending.value && !isLost.value,
  onCured() {
    if (document.activeElement === document.body) opener.value?.focus({ preventScroll: true })
  },
})

const lines = computed(() =>
  (messages.data.value ?? [])
    .flatMap((message) => [
      {
        key: `${message.id}`,
        side: 'person',
        at: message.at,
        words: quoteWords({ text: message.text, files: message.files, news: undefined }),
        isNew: false,
      },
      ...message.replies.map((reply) => ({
        key: `${message.id}:${reply.id}`,
        side: reply.from,
        at: reply.at,
        words: quoteWords(reply),
        isNew: reply.isUnread === true,
      })),
    ])
    .toSorted((one, other) => Date.parse(one.at) - Date.parse(other.at))
    .slice(-most.value),
)
const last = computed(() => {
  const at = lines.value.at(-1)?.at
  return at === undefined ? undefined : { at, words: `${pillWords(dayOf(at)).toLowerCase()}, ${timeWords(at)}` }
})
/* The menu's summary counts them; without it the conversation itself tells what is new. */
const unread = computed(
  () =>
    summary.data.value?.unread ??
    (messages.data.value ?? []).reduce((sum, { replies }) => sum + replies.filter((reply) => reply.isUnread).length, 0),
)
const name = computed(() => (unread.value > 0 ? `${title}: открыть, новых: ${unread.value}` : `${title}: открыть`))
</script>

<template>
  <ChatFrame>
    <template #open>
      <button
        ref="opener"
        type="button"
        class="tile-open absolute inset-x-0 top-0 h-12 cursor-pointer outline-none after:absolute after:inset-x-0 after:top-0 after:h-[999px]"
        :aria-label="name"
        @click="openVoice()"
      />
    </template>
    <template
      v-if="unread > 0"
      #badge
    >
      <UBadge
        size="sm"
        class="rounded-full font-semibold tabular-nums"
        :label="`${unread} ${nounOf(['новое', 'новых', 'новых'], unread)}`"
      />
    </template>
    <template
      v-if="!messages.isPending.value || failure"
      #default
    >
      <div
        v-if="failure"
        class="flex flex-col items-start gap-3 self-stretch"
      >
        <p
          class="text-sm text-pretty text-toned"
          role="alert"
        >
          {{ failure.text }}
        </p>
        <ProfileButton
          label="Повторить"
          color="neutral"
          variant="outline"
          size="sm"
          :is-busy="isRetrying"
          class="pointer-events-auto"
          @click="retry"
        />
      </div>
      <p
        v-else-if="lines.length === 0"
        class="m-auto max-w-xs text-center text-sm text-pretty text-toned"
      >
        Есть вопрос или что-то неудобно? Напишите нам, ответ придёт сюда.
      </p>
      <template v-else>
        <ol class="flex shrink-0 flex-col gap-1.5">
          <li
            v-for="(line, at) in lines"
            :key="line.key"
            class="relative max-w-[88%] rounded-2xl px-3 py-1.5 text-sm"
            :class="[
              line.side === 'person'
                ? 'self-end rounded-br-md bg-primary/10 text-highlighted'
                : 'self-start rounded-bl-md bg-elevated text-default',
              line.isNew && 'font-medium text-highlighted',
              most === LINES && lines.length === LINES && at === 0 && 'max-sm:hidden',
            ]"
          >
            <span
              v-if="line.isNew"
              class="absolute top-1/2 -left-3 size-1.5 -translate-y-1/2 rounded-full bg-primary"
              aria-hidden="true"
            />
            <span class="sr-only">{{
              line.side === 'person' ? 'Вы: ' : line.isNew ? 'Новый ответ: ' : 'Ответ: '
            }}</span>
            <!-- The newest line has two lines of room, those before it one: the tile has one height. -->
            <span
              class="text-pretty wrap-anywhere"
              :class="at === lines.length - 1 ? 'line-clamp-2' : 'line-clamp-1'"
              >{{ line.words }}</span
            >
          </li>
        </ol>
        <p
          v-if="last"
          class="shrink-0 text-xs text-muted"
          :class="lines.at(-1)?.side === 'person' && 'self-end'"
        >
          <time :datetime="last.at">{{ last.words }}</time>
        </p>
      </template>
    </template>
    <template #field>
      <button
        type="button"
        class="pointer-events-auto relative flex h-10 w-full cursor-pointer items-center gap-2 rounded-full text-start outline-primary focus-visible:outline-2 focus-visible:outline-offset-2"
        @click="openVoice()"
      >
        <span
          class="flex h-10 min-w-0 flex-1 items-center truncate rounded-full bg-elevated/60 px-4 text-sm text-toned"
        >
          {{ write }}
        </span>
        <span
          class="grid size-10 shrink-0 place-items-center rounded-full bg-elevated text-toned"
          aria-hidden="true"
        >
          <SendArrowIcon class="size-4.5" />
        </span>
      </button>
    </template>
  </ChatFrame>
</template>
