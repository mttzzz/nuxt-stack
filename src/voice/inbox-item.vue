<script setup lang="ts">
/* ONE MESSAGE as those who answer see it: who wrote, what was on the screen, and the answer. A half-written answer is kept in the browser
   until it is sent: closing, a reload and a failed request lose nothing. Two people may answer at once, so before sending the message is
   read again, and what has appeared meanwhile is shown first. */

import { useAppConfig } from 'nuxt/app'
import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue'

import { UButton, UIcon, ULink, UTextarea } from '#components'

import { OWN_PATH } from '../access/own-path.ts'
import { isFields } from '../errors/fields.ts'
import { createFailureText } from '../errors/index.ts'
import { SparklesIcon } from '../icons.ts'
import { readInboxMessage, useVoiceAnswers } from './data.ts'
import { HammerIcon, ReplyIcon, SendIcon } from './icons.ts'
import VoiceMessageCard from './message.vue'
import PickEntry from './pick-entry.vue'
import { type InboxMessage, type NewsEntry, TEXT_MAX } from './types.ts'

const {
  message,
  team = undefined,
  person = undefined,
  feed,
} = defineProps<{
  message: InboxMessage
  team?: string | undefined
  /** The one who answers: drafts are kept per person. */
  person?: string | undefined
  feed: string
}>()
const emit = defineEmits<{
  changed: [message: InboxMessage]
  /** An answer is being written: the message stays, though somebody else takes it meanwhile. */
  writing: [message: InboxMessage]
}>()

const { icons } = useAppConfig().ui
const answers = useVoiceAnswers()
const failureText = createFailureText()

const name = computed(() => message.author.name ?? 'Человека больше нет в портале')
const about = computed(() => [message.author.note, message.author.email].filter(Boolean).join(' · '))
const address = computed(() => (OWN_PATH.test(message.path) ? message.path : undefined))

/* THE ANSWER */
interface Draft {
  text: string
  /** The replies that were on the screen while it was written. */
  seen: number[]
}
const draftKey = computed(() => `nuxt-stack:voice:answer:${person ?? ''}:${String(message.id)}`)

/* The storage of a browser can refuse: private windows, a full quota. The draft then lives as long as the page. */
function readDraft(): Draft | undefined {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(draftKey.value) ?? 'null')
    return isFields(kept) && typeof kept.text === 'string' && Array.isArray(kept.seen)
      ? { text: kept.text, seen: kept.seen.filter((id) => typeof id === 'number') }
      : undefined
  } catch {
    return undefined
  }
}
function writeDraft(draft: Draft | undefined): void {
  try {
    if (draft) localStorage.setItem(draftKey.value, JSON.stringify(draft))
    else localStorage.removeItem(draftKey.value)
  } catch {
    /* See `readDraft`. */
  }
}

const isWriting = shallowRef(false)
const text = shallowRef('')
const seen = shallowRef<number[]>([])
const hasDraft = shallowRef(false)
watch(draftKey, () => (hasDraft.value = readDraft() !== undefined), { immediate: true })

const unseen = computed(() => message.replies.filter(({ id }) => !seen.value.includes(id)))
const isSending = shallowRef(false)
const answerFailure = shallowRef<string>()
const field = useTemplateRef<{ textareaRef?: HTMLTextAreaElement | null }>('field')
const opener = useTemplateRef<{ $el?: HTMLElement }>('opener')

async function open(): Promise<void> {
  const draft = readDraft()
  text.value = draft?.text ?? ''
  seen.value = draft?.seen ?? message.replies.map(({ id }) => id)
  answerFailure.value = undefined
  isWriting.value = true
  emit('writing', message)
  await nextTick()
  field.value?.textareaRef?.focus()
}
async function close(): Promise<void> {
  isWriting.value = false
  hasDraft.value = readDraft() !== undefined
  await nextTick()
  opener.value?.$el?.focus()
}
watch([text, seen], () => {
  if (isWriting.value) writeDraft(text.value ? { text: text.value, seen: seen.value } : undefined)
})

async function send(): Promise<void> {
  const answer = text.value.trim()
  if (!answer || isSending.value) return
  /* What the person has in front of them now: pressing with a warning on the screen has taken it into account. */
  const shown = new Set(message.replies.map(({ id }) => id))
  isSending.value = true
  answerFailure.value = undefined
  try {
    const now = await readInboxMessage(message.id)
    if (now?.replies.some(({ id }) => !shown.has(id))) {
      emit('changed', now)
      return
    }
    const answered = await answers.answer(message.id, answer)
    text.value = ''
    writeDraft(undefined)
    emit('changed', answered)
    await close()
  } catch (error) {
    /* The method of the failed request says whether it may have written: the read before the write did not. */
    answerFailure.value = failureText(error, { fallback: 'Не удалось отправить ответ' })
  } finally {
    isSending.value = false
  }
}

/* TAKING AND DOING */
const busy = shallowRef<'take' | 'done'>()
const failure = shallowRef<string>()
const isPicking = shallowRef(false)

async function act(kind: 'take' | 'done', write: () => Promise<InboxMessage>, fallback: string): Promise<void> {
  busy.value = kind
  failure.value = undefined
  try {
    emit('changed', await write())
  } catch (error) {
    failure.value = failureText(error, { fallback })
  } finally {
    busy.value = undefined
  }
}
const take = () => act('take', () => answers.take(message.id), 'Не удалось взять в работу')
const done = (entry: NewsEntry) =>
  act('done', () => answers.done(message.id, entry.version), 'Не удалось отметить сделанным')
</script>

<template>
  <li :data-voice-inbox-item="message.id">
    <div class="mb-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
      <h2 class="text-highlighted text-sm font-semibold wrap-anywhere">{{ name }}</h2>
      <p
        v-if="about"
        class="text-muted min-w-0 text-xs wrap-anywhere"
      >
        {{ about }}
      </p>
      <ULink
        v-if="address"
        :to="address"
        raw
        class="text-muted hover:text-default focus-visible:outline-primary ms-auto inline-flex items-center gap-1 rounded-sm text-xs focus-visible:outline-2"
      >
        Открыть то, что было на экране
        <UIcon
          :name="icons.arrowRight"
          class="size-3.5 shrink-0"
        />
      </ULink>
    </div>

    <VoiceMessageCard
      :message="message"
      :team="team"
      :author="message.author.name"
      :feed="feed"
    >
      <ul
        v-if="message.context.length"
        class="text-muted mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs"
        aria-label="Что было на экране"
      >
        <li
          v-for="item in message.context"
          :key="`${item.label}: ${item.value}`"
          class="min-w-0 wrap-anywhere"
        >
          {{ item.label }}: <span class="text-default">{{ item.value }}</span>
        </li>
      </ul>

      <div class="mt-3 flex flex-wrap gap-2">
        <UButton
          v-if="message.state === 'open'"
          :icon="HammerIcon"
          label="Взять в работу"
          color="neutral"
          variant="outline"
          size="sm"
          :loading="busy === 'take'"
          :disabled="busy !== undefined"
          @click="take"
        />
        <UButton
          v-if="!isWriting"
          ref="opener"
          :icon="ReplyIcon"
          :label="hasDraft ? 'Дописать ответ' : 'Ответить'"
          color="neutral"
          variant="outline"
          size="sm"
          @click="open"
        />
        <UButton
          v-if="message.state !== 'done'"
          :icon="SparklesIcon"
          label="Сделано в обновлении…"
          color="neutral"
          variant="outline"
          size="sm"
          :loading="busy === 'done'"
          :disabled="busy !== undefined"
          @click="isPicking = true"
        />
      </div>
      <p
        v-if="failure"
        role="alert"
        class="text-error not-dark:text-error-700 mt-2 text-sm"
      >
        {{ failure }}
      </p>

      <form
        v-if="isWriting"
        class="mt-3 flex flex-col gap-2"
        @submit.prevent="send"
        @keydown.esc.stop.prevent="close"
      >
        <p
          v-if="unseen.length"
          role="status"
          class="bg-warning/10 text-default rounded-md px-3 py-2 text-sm"
        >
          Пока вы писали, в переписке появилось новое — прочитайте выше, прежде чем отправлять.
        </p>
        <UTextarea
          ref="field"
          v-model="text"
          autoresize
          :rows="3"
          :maxrows="14"
          :maxlength="TEXT_MAX"
          aria-label="Ответ"
          placeholder="Ответ увидит человек"
          class="w-full"
          @keydown.enter.ctrl.prevent="send"
          @keydown.enter.meta.prevent="send"
        />
        <p
          v-if="answerFailure"
          role="alert"
          class="text-error not-dark:text-error-700 text-sm"
        >
          {{ answerFailure }}
        </p>
        <div class="flex flex-wrap items-center justify-end gap-2">
          <p class="text-muted me-auto text-xs">
            <template v-if="text.length > TEXT_MAX * 0.9">{{ text.length }} из {{ TEXT_MAX }}</template>
            <span
              v-else
              class="max-sm:hidden"
              >Ctrl+Enter — отправить</span
            >
          </p>
          <UButton
            label="Свернуть"
            color="neutral"
            variant="ghost"
            size="sm"
            @click="close"
          />
          <UButton
            type="submit"
            :icon="SendIcon"
            :label="unseen.length ? 'Отправить всё равно' : 'Отправить'"
            size="sm"
            :loading="isSending"
            :disabled="!text.trim()"
          />
        </div>
      </form>
    </VoiceMessageCard>

    <PickEntry
      v-model:open="isPicking"
      title="В каком обновлении сделано"
      description="Автор получит ответ со ссылкой на это обновление"
      @pick="done"
    />
  </li>
</template>
