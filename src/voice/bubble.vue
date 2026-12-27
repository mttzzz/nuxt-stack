<script setup lang="ts">
/* ONE BUBBLE of the chat: a word of the person on the right, of the team on the left with its round letter. A mouse answers it by the
   button beside it, a finger by pressing on it. */

import { useAppConfig } from 'nuxt/app'
import { computed } from 'vue'

import { UButton, UIcon, ULink } from '#components'

import { createFailureText } from '../errors/index.ts'
import { SparklesIcon } from '../icons.ts'
import type { Bubble } from './chat.ts'
import { newsAddress } from './client.ts'
import DraftFiles from './draft-files.vue'
import { CheckIcon, ChecksIcon, ClockIcon, ReplyIcon } from './icons.ts'
import SentFiles from './sent-files.vue'
import Stamp from './stamp.vue'

const { bubble, team, face, feed, isTouch, canReply, isBlocked, isHighlighted } = defineProps<{
  bubble: Bubble
  team: string
  /** The letter in the round of the team. */
  face: string
  /** The address of the feed of news. */
  feed: string
  isTouch: boolean
  canReply: boolean
  /** It waits behind one that did not go. */
  isBlocked: boolean
  isHighlighted: boolean
}>()
const emit = defineEmits<{
  reply: []
  press: [element: HTMLElement]
  jump: [key: string]
  retry: []
  rewrite: []
  discard: []
}>()

const { icons } = useAppConfig().ui
const failureText = createFailureText({
  unknownOutcome: 'Связь оборвалась',
})

const isOwn = computed(() => bubble.side === 'person')
const words = computed(() => bubble.text || (bubble.news ? 'Готово' : ''))
const hasPictures = computed(() =>
  [...bubble.files, ...(bubble.outgoing?.files ?? []).map(({ file }) => file)].some(({ type }) =>
    type.startsWith('image/'),
  ),
)
const failure = computed(() => {
  const { isFailed = false, error, lost = [] } = bubble.outgoing ?? {}
  if (lost.length > 0)
    return `Не сохранилось: ${lost.slice(0, 2).join(', ')}${lost.length > 2 ? ` и ещё ${lost.length - 2}` : ''}`
  if (!isFailed) return undefined
  return error === undefined ? 'Не отправилось' : failureText(error, { fallback: 'Не отправилось' })
})
const canRetry = computed(() => bubble.outgoing?.lost.length === 0)
const tick = computed(() => {
  if (!isOwn.value) return undefined
  if (bubble.outgoing) return bubble.outgoing.isFailed ? undefined : { icon: ClockIcon, words: 'Отправляется' }
  return bubble.isSeen ? { icon: ChecksIcon, words: 'Прочитано командой' } : { icon: CheckIcon, words: 'Отправлено' }
})

/* A link, a button or a selection of words in the bubble is what was pressed, not the bubble. */
function press(event: MouseEvent): void {
  if (!isTouch || !canReply) return
  if ((event.target as Element).closest('a, button, [role=slider]') || getSelection()?.isCollapsed === false) return
  emit('press', event.currentTarget as HTMLElement)
}
</script>

<template>
  <li
    class="group/row flex flex-wrap items-end gap-x-1.5"
    :class="[isOwn ? 'justify-end' : 'justify-start', bubble.isFirst ? 'mt-2' : 'mt-0.5']"
    :data-voice-row="bubble.key"
    :data-voice-side="bubble.side"
    :data-voice-unread="bubble.isUnread ? bubble.own : undefined"
  >
    <template v-if="!isOwn">
      <span
        v-if="bubble.isLast"
        class="bg-primary-700 flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
        aria-hidden="true"
      >
        {{ face }}
      </span>
      <span
        v-else
        class="size-7 shrink-0"
      />
    </template>
    <div
      class="text-highlighted flex max-w-[82%] min-w-0 flex-col gap-1 rounded-2xl px-3 py-1.5 text-sm/5 transition-shadow"
      :class="[
        isOwn ? 'bg-primary/15 dark:bg-primary/25' : 'bg-default dark:bg-elevated shadow-xs',
        bubble.isLast && (isOwn ? 'rounded-ee-sm' : 'rounded-es-sm'),
        hasPictures && 'w-[82%]',
        isHighlighted && 'ring-primary ring-2',
        isTouch && canReply && 'cursor-pointer',
      ]"
      data-voice-bubble
      @click="press"
    >
      <span class="sr-only">{{ isOwn ? 'Вы:' : `${team}:` }}</span>
      <button
        v-if="bubble.quote"
        type="button"
        class="border-primary focus-visible:outline-primary mb-0.5 block min-w-0 rounded-sm border-s-2 ps-2 text-start text-xs/4 focus-visible:outline-2"
        data-voice-quote
        @click="emit('jump', bubble.quote.key)"
      >
        <span class="sr-only">Перейти к сообщению, на которое это ответ: </span>
        <span
          class="not-dark:text-primary-800 block font-semibold"
          :class="isOwn ? 'text-primary dark:text-primary-300' : 'text-primary'"
        >
          {{ bubble.quote.side === 'team' ? team : 'Вы' }}
        </span>
        <span
          class="text-toned block truncate"
          :title="bubble.quote.words"
          >{{ bubble.quote.words }}</span
        >
      </button>
      <SentFiles
        v-if="bubble.files.length"
        :files="bubble.files"
        :at="bubble.at"
        bubble
      />
      <template v-if="bubble.outgoing?.files.length">
        <DraftFiles
          :files="bubble.outgoing.files"
          readonly
        />
        <p
          v-if="!bubble.outgoing.isFailed"
          class="text-toned text-xs tabular-nums"
        >
          загружаю {{ bubble.outgoing.percent }}%
        </p>
      </template>
      <p
        v-if="words"
        class="flow-root wrap-anywhere"
      >
        <span class="whitespace-pre-line">{{ words }}</span
        ><Stamp
          v-if="!bubble.news"
          :at="bubble.at"
          :tick="tick"
          class="float-end ms-2 mt-1.5"
        />
      </p>
      <ULink
        v-if="bubble.news"
        :to="newsAddress(feed, bubble.news.version)"
        raw
        class="border-default text-primary not-dark:text-primary-800 focus-visible:outline-primary mt-0.5 flex items-start gap-2 rounded-sm border-t pt-1.5 text-[13px]/4 font-semibold hover:underline focus-visible:outline-2"
      >
        <UIcon
          :name="SparklesIcon"
          class="size-4 shrink-0"
        />
        <span class="min-w-0 flex-1 wrap-anywhere">{{ bubble.news.title }}</span>
        <UIcon
          :name="icons.chevronRight"
          class="size-4 shrink-0"
        />
      </ULink>
      <Stamp
        v-if="!words || bubble.news"
        :at="bubble.at"
        :tick="tick"
        class="self-end"
      />
    </div>
    <UButton
      v-if="canReply"
      :icon="ReplyIcon"
      aria-label="Ответить"
      color="neutral"
      variant="ghost"
      size="xs"
      square
      class="self-center rounded-full opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 pointer-coarse:sr-only pointer-coarse:start-2 pointer-coarse:focus-visible:not-sr-only"
      :class="isOwn && 'order-first'"
      @click="emit('reply')"
    />
    <p
      v-if="failure"
      role="alert"
      class="text-error not-dark:text-error-700 flex basis-full flex-wrap items-center justify-end gap-x-3 pt-0.5 text-xs"
    >
      {{ failure }}
      <span class="flex gap-x-3">
        <UButton
          v-if="canRetry"
          label="Повторить"
          variant="link"
          color="error"
          size="xs"
          class="not-dark:text-error-700 p-0 font-semibold"
          @click="emit('retry')"
        />
        <UButton
          v-if="bubble.text"
          label="Изменить"
          variant="link"
          color="neutral"
          size="xs"
          class="text-toned p-0"
          @click="emit('rewrite')"
        />
        <UButton
          label="Удалить"
          variant="link"
          color="neutral"
          size="xs"
          class="text-toned p-0"
          @click="emit('discard')"
        />
      </span>
    </p>
    <p
      v-else-if="isBlocked"
      class="text-toned basis-full pt-0.5 text-end text-xs"
    >
      Ждёт предыдущее
    </p>
  </li>
</template>
