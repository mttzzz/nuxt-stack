<script setup lang="ts">
/* «СКАЗАТЬ, ЧТО НЕУДОБНО»: one field, what attaches itself, and the person's own messages with their correspondence. The page stays in sight
   beside it. The menu takes it from the network only when it is first wanted. */

import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { useAppConfig, useRoute, useRuntimeConfig } from 'nuxt/app'
import {
  type Component,
  computed,
  markRaw,
  type MaybeRefOrGetter,
  nextTick,
  onBeforeUnmount,
  shallowReactive,
  shallowRef,
  toValue,
  useTemplateRef,
  watch,
} from 'vue'

import { UButton, UFormField, UIcon, USelect, USlideover, UTextarea } from '#components'

import { createFailureText } from '../errors/index.ts'
import { rememberSaid } from '../errors/said.ts'
import { FileIcon, ImageIcon, PaperclipIcon, ScreenIcon, SendIcon, TagIcon } from '../icons.ts'
import { useOperation } from '../operations/client.ts'
import { OWN_VISIT } from '../people/visit.ts'
import { readAfterWrite } from '../query/index.ts'
import { uploadFiles } from '../uploads/client.ts'
import type { UploadTicket } from '../uploads/rules.ts'
import { useVoiceSummary, voiceKeys, type VoicePage, voicePageOf } from './client.ts'
import { momentWords } from './dates.ts'
import { draftOf } from './draft.ts'
import MessageCard from './message.vue'
import { useSlow } from './slow.ts'
import {
  CONTEXT_MAX,
  FILES_MAX,
  TEXT_MAX,
  type SendBody,
  type VoiceAttachment,
  type VoiceMessage,
  type VoiceSummary,
} from './types.ts'

const {
  pages,
  attach = undefined,
  feed,
  before = '',
  visited,
  opener = undefined,
  target = undefined,
} = defineProps<{
  pages: readonly VoicePage[]
  attach?: MaybeRefOrGetter<readonly VoiceAttachment[]> | undefined
  feed: string
  /** The address of the page before the one on the screen. */
  before?: string
  /** Where each page of the menu was last seen, by its `to`. */
  visited: ReadonlyMap<string, string>
  /** The line of the menu: the focus goes back to it. */
  opener?: HTMLElement | undefined
  /** The message a letter or a notice has led to. */
  target?: number | undefined
}>()
const isOpen = defineModel<boolean>('open', { required: true })

const route = useRoute()
const config = useRuntimeConfig()
const client = useQueryClient()
const { run } = useOperation()
const { icons } = useAppConfig().ui
const failureText = createFailureText({
  unknownOutcome: 'Связь оборвалась. Попробуйте ещё раз: сообщение не уйдёт дважды',
})
/* A finger has no `Ctrl+V`, and a focus it did not ask for raises its keyboard. */
const isTouch = matchMedia('(pointer: coarse)').matches
const field = useTemplateRef<{ textareaRef?: HTMLTextAreaElement | null }>('field')

const summary = useVoiceSummary()
const isVisit = computed(() => summary.data.value?.isVisit === true)
const hasFiles = computed(() => summary.data.value?.hasFiles === true && !isVisit.value)
/* Not a `computed`: taking a draft restores and keeps it. */
const draft = shallowRef(draftOf(summary.data.value?.person))
watch(
  () => summary.data.value?.person,
  (person) => {
    draft.value = draftOf(person)
  },
)

const messages = useQuery({
  queryKey: voiceKeys.messages,
  queryFn: ({ signal }) => $fetch<VoiceMessage[]>('/api/voice/messages', { signal }),
  /* Answers are signalled only by a live channel: without one they are read at every opening. */
  refetchOnMount: 'always',
  meta: { ownFailure: true },
})

/* What the panel could not read: words and one button, whichever of the two reads it was. */
const isSlow = useSlow(() => messages.isPending.value || summary.isPending.value)
const trouble = computed(() => {
  if (messages.isError.value) {
    return failureText(messages.error.value, { fallback: 'Не удалось загрузить ваши сообщения' })
  }
  if (summary.isError.value && summary.data.value === undefined) return 'Не удалось загрузить: файл пока не приложить'
  return isSlow.value ? 'Сервер не отвечает дольше обычного, сообщения ещё не загрузились' : undefined
})
function readAgain(): void {
  void messages.refetch()
  void summary.refetch()
}

/* «О КАКОЙ СТРАНИЦЕ»: the one on the screen, the one before, the menu, the whole portal. */
const WHOLE = '*'
const here = computed(() => voicePageOf(route.fullPath, pages))
const back = computed(() => (before ? voicePageOf(before, pages) : undefined))
const choices = computed(() => [
  ...[...new Set([here.value, back.value, ...pages])]
    .filter((page) => page !== undefined)
    .map(({ label, to }) => ({ label, value: to })),
  { label: 'Весь портал', value: WHOLE },
])
const about = computed({
  get: () => {
    const { about: chosen } = draft.value
    return choices.value.some(({ value }) => value === chosen) ? chosen! : ((here.value ?? back.value)?.to ?? WHOLE)
  },
  set: (value: string) => {
    draft.value.about = value
  },
})

/* The address with its query: whoever answers opens the same picture. */
function address(): string {
  const full = about.value === WHOLE || about.value === here.value?.to ? route.fullPath : visited.get(about.value)
  const seen = full ?? about.value
  return seen.length > 500 ? seen.split(/[?#]/u, 1)[0]!.slice(0, 500) : seen
}

/* «ПРИЛОЖИТСЯ САМО»: what is on the screen at the opening of the panel. */
interface Line extends VoiceAttachment {
  drawn?: Component
}
const collected = shallowRef<readonly Line[]>([])
const shown = computed(() => collected.value.filter(({ label }) => !draft.value.removed.includes(label)))

/* Others name Chrome and Safari too: they come first. */
const BROWSERS = [
  [/(?:Edg|EdgA|EdgiOS)\/(?<major>\d+)/u, 'Edge'],
  [/OPR\/(?<major>\d+)/u, 'Opera'],
  [/YaBrowser\/(?<major>\d+)/u, 'Яндекс Браузер'],
  [/(?:Firefox|FxiOS)\/(?<major>\d+)/u, 'Firefox'],
  [/(?:Chrome|CriOS)\/(?<major>\d+)/u, 'Chrome'],
  [/Version\/(?<major>\d+).* Safari\//u, 'Safari'],
] as const

function collect(): void {
  const { userAgent } = navigator
  const [pattern, name] = BROWSERS.find(([known]) => known.test(userAgent)) ?? []
  const browser = pattern ? `${name} ${pattern.exec(userAgent)!.groups!.major}` : 'браузер не назван'
  const release = config.public.sentry?.release ?? config.app.buildId
  /* A commit or a UUID whole is noise: its start names the build. */
  const build = /^[\da-f-]{16,}$/iu.test(release) ? release.slice(0, 8) : release
  const theme = document.documentElement.classList.contains('dark') ? 'тёмная' : 'светлая'
  collected.value = [
    ...(toValue(attach) ?? []).slice(0, CONTEXT_MAX - 2),
    { label: 'Экран', value: `${window.innerWidth}×${window.innerHeight}, ${theme} тема`, drawn: ScreenIcon },
    { label: 'Версия', value: `${build}, ${browser}`, drawn: TagIcon },
  ]
}

/* SENDING. */
const isSent = shallowRef(false)
watch(
  () => draft.value.text,
  (text) => {
    draft.value.error = undefined
    if (text !== '') isSent.value = false
  },
)

async function send(): Promise<void> {
  const now = draft.value
  const text = now.text.trim()
  if (text === '' || now.isSending || isVisit.value) return
  const files = [...now.files]
  const mark = JSON.stringify([
    text,
    about.value,
    shown.value.map(({ label }) => label),
    files.map(({ name, size }) => [name, size]),
  ])
  if (now.attempt?.mark !== mark) {
    const body = {
      text,
      page: choices.value.find(({ value }) => value === about.value)!.label,
      path: address(),
      context: shown.value.map(({ icon, label, value }) => ({ ...(icon !== undefined && { icon }), label, value })),
    }
    now.attempt = { mark, body }
  }
  const { body } = now.attempt
  now.isSending = true
  now.error = undefined
  now.percent = 0
  isSent.value = false
  try {
    const message = await uploadFiles(files, {
      ticket: (file) => $fetch<UploadTicket>('/api/voice/files', { method: 'POST', body: file }),
      save: (keys) => run<VoiceMessage>('/api/voice/messages', { body: { ...body, files: keys } }),
      onProgress: (percent) => {
        now.percent = percent
      },
    })
    client.setQueryData<VoiceMessage[]>(voiceKeys.messages, (list) =>
      list ? [message, ...list.filter(({ id }) => id !== message.id)] : undefined,
    )
    void readAfterWrite(client, voiceKeys.messages)
    Object.assign(now, { text: '', files: [], removed: [], about: undefined, attempt: undefined })
    isSent.value = true
  } catch (error) {
    now.error = markRaw(error as object)
  } finally {
    now.isSending = false
    await nextTick()
    /* The button that was pressed went dead meanwhile and lost the focus. */
    if (!isTouch && !document.activeElement?.matches('input, textarea')) field.value?.textareaRef?.focus()
  }
}
const sendFailure = computed(
  () => draft.value.error && failureText(draft.value.error, { fallback: 'Не отправилось, попробуйте ещё раз' }),
)

/* FILES: the button, a drop, a screenshot from the clipboard. */
const picker = useTemplateRef<HTMLInputElement>('picker')
const pasteKeys = /Mac|iPhone|iPad/u.test(navigator.userAgent) ? '⌘V' : 'Ctrl+V'
const fileWords = isTouch ? 'Файл' : `Файл или ${pasteKeys}`

function add(files: Iterable<File>): void {
  const now = draft.value
  if (now.isSending) return
  const list = [...files]
  const room = FILES_MAX - now.files.length
  now.files = [...now.files, ...list.slice(0, room)]
  now.error = list.length > room ? new Error(`Не больше ${FILES_MAX} файлов в одном сообщении`) : undefined
}

function picked(): void {
  const input = picker.value!
  add(input.files ?? [])
  /* The same file chosen again is a change too. */
  input.value = ''
}

function onPaste(event: ClipboardEvent): void {
  const data = event.clipboardData
  /* Copied text comes with a picture of itself from some programs: the words are what was meant. */
  if (!hasFiles.value || !data || data.types.includes('text/plain') || data.files.length === 0) return
  event.preventDefault()
  add(
    Array.from(data.files, (file) =>
      file.name === 'image.png' ? new File([file], 'Снимок экрана.png', { type: file.type }) : file,
    ),
  )
}
const hasDraggedFiles = (event: DragEvent): boolean =>
  hasFiles.value && event.dataTransfer?.types.includes('Files') === true
function onDragover(event: DragEvent): void {
  if (hasDraggedFiles(event)) event.preventDefault()
}
function onDrop(event: DragEvent): void {
  if (!hasDraggedFiles(event)) return
  event.preventDefault()
  add(event.dataTransfer!.files)
}

/* «ДОПИСАТЬ…» */
const unfolded = shallowReactive(new Set<number>())
async function reply({ id }: VoiceMessage): Promise<void> {
  const now = draft.value
  const text = (now.replies.get(id) ?? '').trim()
  if (text === '' || now.replying.has(id)) return
  now.replying.add(id)
  now.replyErrors.delete(id)
  try {
    const saved = await run<VoiceMessage>(`/api/voice/messages/${id}/replies`, { body: { text } })
    now.replies.delete(id)
    client.setQueryData<VoiceMessage[]>(voiceKeys.messages, (list) =>
      list?.map((message) => (message.id === id ? saved : message)),
    )
    void readAfterWrite(client, voiceKeys.messages)
  } catch (error) {
    now.replyErrors.set(id, error)
  } finally {
    now.replying.delete(id)
  }
}
const replyFailure = (id: number): string | undefined =>
  draft.value.replyErrors.has(id)
    ? failureText(draft.value.replyErrors.get(id), { fallback: 'Не отправилось, попробуйте ещё раз' })
    : undefined

/* READ: only the replies that have been on the screen. */
const area = useTemplateRef<HTMLElement>('area')
const marked = new Set<number>()
let observer: IntersectionObserver | undefined

/* The dot of the menu follows at once. */
function countUnread(by: number): void {
  client.setQueryData<VoiceSummary>(voiceKeys.summary, (now) => now && { ...now, unread: Math.max(0, now.unread + by) })
}

async function markRead(replies: number[]): Promise<void> {
  for (const id of replies) marked.add(id)
  countUnread(-replies.length)
  try {
    await $fetch('/api/voice/messages/read', { method: 'POST', body: { replies } })
  } catch (error) {
    /* Nobody asked for this write: nothing speaks of it, the next look at them tries again. */
    rememberSaid(error)
    for (const id of replies) marked.delete(id)
    countUnread(replies.length)
  }
}

function watchUnread(): void {
  observer?.disconnect()
  if (!area.value || isVisit.value) return
  observer = new IntersectionObserver((entries) => {
    const seen = entries
      .filter(({ isIntersecting }) => isIntersecting)
      .map(({ target: element }) => Number(element.getAttribute('data-voice-unread')))
      .filter((id) => !marked.has(id))
    if (seen.length > 0) void markRead(seen)
  })
  for (const element of area.value.querySelectorAll('[data-voice-unread]')) observer.observe(element)
}
watch([() => messages.data.value, area, isVisit], watchUnread, { flush: 'post' })
onBeforeUnmount(() => observer?.disconnect())

/* AT AN OPENING: a letter leads to its message, an unread answer is brought into sight, otherwise the field waits. */
let isLooking = false

async function look(): Promise<void> {
  if (!isLooking || !area.value || messages.data.value === undefined) return
  await nextTick()
  const found =
    target === undefined
      ? area.value?.querySelector('[data-voice-unread]')?.closest('[data-voice-message]')
      : area.value?.querySelector(`[data-voice-message="${target}"]`)
  if (found) found.scrollIntoView({ block: 'start' })
  /* What is in the cache may be older than what led here. */
  if (found || !messages.isFetching.value) isLooking = false
}
watch([() => messages.data.value, messages.isFetching, area], look, { flush: 'post' })

watch(
  [isOpen, () => target],
  ([open]) => {
    if (!open) return
    collect()
    const now = draft.value
    /* Nothing written yet: the choices made about it are forgotten too. */
    if (now.text === '' && now.files.length === 0) Object.assign(now, { about: undefined, removed: [] })
    now.error = undefined
    isSent.value = false
    isLooking = target !== undefined || (summary.data.value?.unread ?? 0) > 0
    /* A first mounting reads them itself. */
    if (messages.data.value !== undefined) void messages.refetch({ cancelRefetch: false })
    void look()
  },
  { immediate: true },
)

const events = {
  onOpenAutoFocus(event: Event) {
    event.preventDefault()
    const textarea = field.value?.textareaRef
    if (!isLooking && textarea && !textarea.disabled) textarea.focus()
    else (event.target as HTMLElement).focus()
  },
  onCloseAutoFocus(event: Event) {
    if (!opener?.isConnected) return
    event.preventDefault()
    opener.focus()
  },
  onPaste,
  onDragover,
  onDrop,
}
</script>

<template>
  <USlideover
    v-model:open="isOpen"
    title="Сказать, что неудобно"
    description="Читает команда портала. Можно одной строкой."
    :close="{ 'aria-label': 'Закрыть' }"
    :content="events"
    :ui="{ content: 'max-w-md' }"
  >
    <template #body>
      <div
        ref="area"
        class="flex flex-col gap-5"
      >
        <form
          class="flex flex-col gap-3"
          novalidate
          @submit.prevent="send"
        >
          <p
            v-if="isVisit"
            class="rounded-lg border border-default bg-elevated px-3 py-2 text-sm text-default"
            role="note"
          >
            {{ OWN_VISIT }}
          </p>
          <UTextarea
            ref="field"
            v-model="draft.text"
            :rows="3"
            autoresize
            :maxlength="TEXT_MAX"
            :readonly="draft.isSending"
            :disabled="isVisit"
            placeholder="Что мешает или чего не хватает?"
            aria-label="Что неудобно"
            class="w-full"
            @keydown.ctrl.enter.prevent="send"
            @keydown.meta.enter.prevent="send"
          />
          <div
            v-if="hasFiles"
            class="flex flex-wrap items-center gap-2"
          >
            <span
              v-for="(file, index) in draft.files"
              :key="index"
              class="flex max-w-full items-center gap-1.5 rounded-md bg-elevated py-0.5 ps-2 pe-0.5 text-xs text-default"
            >
              <UIcon
                :name="file.type.startsWith('image/') ? ImageIcon : FileIcon"
                class="size-3.5 shrink-0"
              />
              <span class="min-w-0 wrap-anywhere">{{ file.name }}</span>
              <UButton
                :icon="icons.close"
                :aria-label="`Убрать «${file.name}»`"
                :disabled="draft.isSending"
                color="neutral"
                variant="ghost"
                size="xs"
                square
                @click="draft.files = draft.files.filter((_, at) => at !== index)"
              />
            </span>
            <UButton
              :icon="PaperclipIcon"
              :label="fileWords"
              :disabled="draft.isSending"
              color="neutral"
              variant="ghost"
              size="xs"
              class="text-muted"
              @click="picker?.click()"
            />
            <input
              ref="picker"
              type="file"
              multiple
              class="hidden"
              @change="picked"
            />
          </div>
          <UFormField label="О какой странице">
            <USelect
              v-model="about"
              :items="choices"
              :disabled="isVisit"
              class="w-full"
            />
          </UFormField>
          <div
            v-if="shown.length"
            class="rounded-lg border border-default"
          >
            <p class="border-b border-default px-3 py-1.5 text-xs font-medium text-muted">Приложится само</p>
            <ul
              class="divide-y divide-default text-sm"
              aria-label="Приложится само"
            >
              <li
                v-for="line in shown"
                :key="line.label"
                class="flex items-center gap-2 py-0.5 ps-3 pe-1"
              >
                <UIcon
                  v-if="line.drawn ?? line.icon"
                  :name="line.drawn ?? line.icon!"
                  class="size-4 shrink-0 text-muted"
                />
                <span
                  v-else
                  class="size-4 shrink-0"
                />
                <span class="w-16 shrink-0 text-muted">{{ line.label }}</span>
                <span class="min-w-0 flex-1 wrap-anywhere text-highlighted">{{ line.value }}</span>
                <UButton
                  :icon="icons.close"
                  :aria-label="`Не прикладывать: ${line.label}`"
                  :disabled="draft.isSending"
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  square
                  @click="draft.removed = [...draft.removed, line.label]"
                />
              </li>
            </ul>
          </div>
          <p
            v-if="sendFailure"
            role="alert"
            class="text-sm text-error"
          >
            {{ sendFailure }}
          </p>
          <p
            v-if="isSent"
            role="status"
            class="text-sm text-toned"
          >
            Отправлено. Ответ появится здесь же.
          </p>
          <div class="flex items-center justify-end gap-3">
            <span
              v-if="draft.isSending && draft.files.length"
              class="text-xs text-muted tabular-nums"
              role="status"
            >
              Загружаю файлы: {{ draft.percent }}%
            </span>
            <UButton
              type="submit"
              label="Отправить"
              :icon="SendIcon"
              :loading="draft.isSending"
              :disabled="draft.text.trim() === '' || isVisit"
            />
          </div>
        </form>

        <div
          v-if="trouble"
          role="alert"
          class="flex flex-wrap items-center justify-between gap-2 text-sm text-error"
        >
          <span>{{ trouble }}</span>
          <UButton
            label="Повторить"
            color="neutral"
            variant="outline"
            size="xs"
            @click="readAgain"
          />
        </div>

        <section
          v-if="messages.data.value?.length"
          aria-labelledby="voice-mine"
        >
          <h3
            id="voice-mine"
            class="mb-2 text-xs font-semibold tracking-wide text-muted uppercase"
          >
            Мои сообщения · {{ messages.data.value.length }}
          </h3>
          <ul class="flex flex-col gap-2">
            <li
              v-for="message in messages.data.value"
              :key="message.id"
              class="flex scroll-mt-9 flex-col gap-2"
            >
              <MessageCard
                :message="message"
                :team="summary.data.value?.team"
                :feed="feed"
              />
              <template v-if="!isVisit">
                <UButton
                  v-if="message.state === 'done' && !unfolded.has(message.id) && !draft.replies.get(message.id)"
                  label="Дописать…"
                  color="neutral"
                  variant="link"
                  size="xs"
                  class="self-start text-muted"
                  @click="unfolded.add(message.id)"
                />
                <form
                  v-else
                  class="flex items-end gap-2"
                  @submit.prevent="reply(message)"
                >
                  <UTextarea
                    :model-value="draft.replies.get(message.id) ?? ''"
                    :rows="1"
                    autoresize
                    :autofocus="unfolded.has(message.id)"
                    :maxlength="TEXT_MAX"
                    :readonly="draft.replying.has(message.id)"
                    placeholder="Дописать…"
                    :aria-label="`Дописать к сообщению ${momentWords(message.at)}`"
                    class="min-w-0 flex-1"
                    @update:model-value="draft.replies.set(message.id, String($event))"
                    @keydown.ctrl.enter.prevent="reply(message)"
                    @keydown.meta.enter.prevent="reply(message)"
                  />
                  <UButton
                    v-if="draft.replies.get(message.id)?.trim()"
                    type="submit"
                    :icon="SendIcon"
                    :loading="draft.replying.has(message.id)"
                    aria-label="Отправить дописанное"
                    square
                  />
                </form>
                <p
                  v-if="replyFailure(message.id)"
                  role="alert"
                  class="text-sm text-error"
                >
                  {{ replyFailure(message.id) }}
                </p>
              </template>
            </li>
          </ul>
        </section>
      </div>
    </template>
  </USlideover>
</template>
