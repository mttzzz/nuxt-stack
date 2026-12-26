<script setup lang="ts">
/* «СКАЗАТЬ, ЧТО НЕУДОБНО»: one field for words, files and a voice, what attaches itself, and the person's own messages with their
   correspondence. The page stays in sight beside it. The menu takes it from the network only when it is first wanted. */

import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { useAppConfig, useRoute, useRuntimeConfig } from 'nuxt/app'
import {
  type Component,
  computed,
  type MaybeRefOrGetter,
  nextTick,
  onBeforeUnmount,
  shallowReactive,
  shallowRef,
  toValue,
  useTemplateRef,
  watch,
} from 'vue'

import { UButton, UFormField, UIcon, USelect, USlideover } from '#components'

import { createFailureText } from '../errors/index.ts'
import { rememberSaid } from '../errors/said.ts'
import { ScreenIcon, TagIcon } from '../icons.ts'
import { useOperation } from '../operations/client.ts'
import { OWN_VISIT } from '../people/visit.ts'
import { readAfterWrite } from '../query/index.ts'
import { request, useVoiceSummary, voiceKeys, type VoicePage, voicePageOf } from './client.ts'
import Composer from './composer.vue'
import { momentWords } from './dates.ts'
import { addFiles, deliver, draftOf, isFileDrag, pastedFiles, replyOf } from './draft.ts'
import MessageCard from './message.vue'
import { canRecord } from './recorder.ts'
import { recording } from './recording-state.ts'
import { useSlow } from './slow.ts'
import { useTranscripts } from './transcripts.ts'
import { CONTEXT_MAX, type VoiceAttachment, type VoiceMessage, type VoiceSummary } from './types.ts'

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
const failureText = createFailureText()
/* A finger's screen: a focus the person did not ask for raises the keyboard over the panel. */
const isTouch = matchMedia('(pointer: coarse)').matches

const summary = useVoiceSummary()
const isVisit = computed(() => summary.data.value?.isVisit === true)
const canAttach = computed(() => summary.data.value?.hasFiles === true && !isVisit.value)
const isRecordable = canRecord()
const words = computed(() =>
  canAttach.value && isRecordable
    ? 'Читает команда портала. Пишите как есть или скажите голосом.'
    : 'Читает команда портала. Можно одной строкой.',
)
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
  queryFn: ({ signal }) => request<VoiceMessage[]>('/api/voice/messages', { signal }),
  /* Answers are signalled only by a live channel: without one they are read at every opening. */
  refetchOnMount: 'always',
  meta: { ownFailure: true },
})
/* Each message has its letter before it is drawn. */
watch(
  [() => messages.data.value, draft],
  ([list]) => {
    for (const { id } of list ?? []) replyOf(draft.value, id)
  },
  { immediate: true },
)
useTranscripts(
  () => (isOpen.value ? (messages.data.value ?? []) : []),
  async () => client.setQueryData(voiceKeys.messages, await request<VoiceMessage[]>('/api/voice/messages')),
)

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

/* «ПРИЛОЖИТСЯ САМО»: what is on the screen at the opening of the panel. The portal's lines describe the page on the screen: with another page
   chosen, or «Весь портал», they do not go. A screen that is no page of the menu and has none before it is «Весь портал» itself. */
type Line = VoiceAttachment & { drawn?: Component }
const collected = shallowRef<{ page: readonly Line[]; own: readonly Line[] }>({ page: [], own: [] })
const isAboutScreen = computed(() => about.value === (here.value?.to ?? (back.value ? undefined : WHOLE)))
const shown = computed(() =>
  [...(isAboutScreen.value ? collected.value.page : []), ...collected.value.own].filter(
    ({ label }) => !draft.value.removed.includes(label),
  ),
)

/* A redirect of the portal changes the screen under an open panel: what attaches itself is taken from the screen that stays. */
watch(
  () => route.path,
  () => {
    if (isOpen.value) collect()
  },
)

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
  /* A release set to nothing is no release. */
  const release = config.public.sentry?.release || config.app.buildId
  /* A commit or a UUID whole is noise: its start names the build. */
  const build = /^[\da-f-]{16,}$/iu.test(release) ? release.slice(0, 8) : release
  const theme = document.documentElement.classList.contains('dark') ? 'тёмная' : 'светлая'
  collected.value = {
    page: (toValue(attach) ?? []).slice(0, CONTEXT_MAX - 2),
    own: [
      { label: 'Экран', value: `${window.innerWidth}×${window.innerHeight}, ${theme} тема`, drawn: ScreenIcon },
      { label: 'Версия', value: [build, browser].filter(Boolean).join(', '), drawn: TagIcon },
    ],
  }
}

/* SENDING. */
const main = useTemplateRef<InstanceType<typeof Composer>>('main')
const isSent = shallowRef(false)
watch(
  () => draft.value.letter.text,
  (text) => {
    if (text !== '') isSent.value = false
  },
)

/* The message as it is listed now: a written one comes first, a written reply stands in place of its message. */
function put(message: VoiceMessage): void {
  client.setQueryData<VoiceMessage[]>(voiceKeys.messages, (list) => {
    if (!list) return undefined
    return list.some(({ id }) => id === message.id)
      ? list.map((one) => (one.id === message.id ? message : one))
      : [message, ...list]
  })
  void readAfterWrite(client, voiceKeys.messages)
}

async function send(): Promise<void> {
  const now = draft.value
  const { letter } = now
  const text = letter.text.trim()
  const mark = JSON.stringify([
    text,
    about.value,
    shown.value.map(({ label }) => label),
    letter.files.map(({ file }) => [file.name, file.size]),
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
  isSent.value = false
  const message = await deliver(letter, (files) =>
    run<VoiceMessage>('/api/voice/messages', { body: { ...body, files } }),
  )
  if (message === undefined) return
  put(message)
  Object.assign(now, { removed: [], about: undefined, attempt: undefined })
  isSent.value = true
  await nextTick()
  /* The button that was pressed went dead and lost the focus. */
  if (!isTouch && !document.activeElement?.matches('input, textarea')) main.value?.focus()
}

/* «ДОПИСАТЬ…» */
const unfolded = shallowReactive(new Set<number>())
/* A finished message offers it by a link; whatever is already written or being said stays in sight. */
function isFolded({ id, state }: VoiceMessage): boolean {
  if (state !== 'done' || unfolded.has(id)) return false
  const letter = draft.value.replies.get(id)
  return !letter?.text && !letter?.files.length && recording.value?.letter !== letter
}
async function reply({ id }: VoiceMessage): Promise<void> {
  const letter = replyOf(draft.value, id)
  const text = letter.text.trim()
  const message = await deliver(letter, (files) =>
    run<VoiceMessage>(`/api/voice/messages/${id}/replies`, { body: { text, files } }),
  )
  if (message !== undefined) put(message)
}

/* FILES dropped or pasted anywhere on the panel but a «Дописать…» go to the new message. */
function add(files: Iterable<File>): void {
  const { letter } = draft.value
  if (!letter.isSending) addFiles(letter, files)
}
function onPaste(event: ClipboardEvent): void {
  const files = canAttach.value ? pastedFiles(event) : []
  if (files.length === 0) return
  event.preventDefault()
  add(files)
}
function onDragover(event: DragEvent): void {
  if (canAttach.value && isFileDrag(event)) event.preventDefault()
}
function onDrop(event: DragEvent): void {
  if (!canAttach.value || !isFileDrag(event)) return
  event.preventDefault()
  add(event.dataTransfer!.files)
}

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
    await request('/api/voice/messages/read', { method: 'POST', body: { replies } })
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

/* AT AN OPENING: a recording that runs or a letter leads to its message, an unread answer is brought into sight, otherwise the field
   waits. */
let isLooking = false
/* The message whose «Дописать…» is being said. */
const saying = (): number | undefined =>
  [...draft.value.replies].find(([, letter]) => letter === recording.value?.letter)?.[0]

async function look(): Promise<void> {
  if (!isLooking || !area.value || messages.data.value === undefined) return
  await nextTick()
  const id = saying() ?? target
  const found =
    id === undefined
      ? area.value?.querySelector('[data-voice-unread]')?.closest('[data-voice-message]')
      : area.value?.querySelector(`[data-voice-message="${id}"]`)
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
    if (now.letter.text === '' && now.letter.files.length === 0) Object.assign(now, { about: undefined, removed: [] })
    now.letter.error = undefined
    isSent.value = false
    isLooking = saying() !== undefined || target !== undefined || (summary.data.value?.unread ?? 0) > 0
    /* A first mounting reads them itself. */
    if (messages.data.value !== undefined) void messages.refetch({ cancelRefetch: false })
    void look()
  },
  { immediate: true },
)

/* On a phone held sideways the head gives its room to the field: the keyboard leaves a strip of the screen. */
const slideover = {
  content: 'max-w-md',
  header: '[@media(max-height:32rem)]:min-h-0 [@media(max-height:32rem)]:py-2',
  description: '[@media(max-height:32rem)]:sr-only',
  body: '[@media(max-height:32rem)]:py-2',
}

const events = {
  onOpenAutoFocus(event: Event) {
    event.preventDefault()
    const content = event.target as HTMLElement
    const textarea = content.querySelector<HTMLTextAreaElement>('textarea')
    if (!isTouch && !isLooking && textarea && !textarea.disabled) textarea.focus()
    else content.focus()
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
    :description="words"
    :close="{ 'aria-label': 'Закрыть' }"
    :content="events"
    :ui="slideover"
  >
    <template #body>
      <div
        ref="area"
        class="flex flex-col gap-5"
      >
        <form
          class="flex flex-col gap-3"
          novalidate
          @submit.prevent
        >
          <p
            v-if="isVisit"
            class="rounded-lg border border-default bg-elevated px-3 py-2 text-sm text-default"
            role="note"
          >
            {{ OWN_VISIT }}
          </p>
          <Composer
            ref="main"
            :letter="draft.letter"
            :person="summary.data.value?.person"
            :can-attach="canAttach"
            :disabled="isVisit"
            label="Что неудобно"
            placeholder="Что мешает или чего не хватает?"
            @send="send"
          />
          <p
            v-if="isSent"
            role="status"
            class="text-sm text-toned"
          >
            Отправлено. Ответ появится здесь же.
          </p>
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
              class="py-1 text-sm"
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
                <span class="w-20 shrink-0 text-muted">{{ line.label }}</span>
                <span class="min-w-0 flex-1 wrap-anywhere text-highlighted">{{ line.value }}</span>
                <UButton
                  :icon="icons.close"
                  :aria-label="`Не прикладывать: ${line.label}`"
                  :disabled="draft.letter.isSending"
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  class="text-muted"
                  square
                  @click="draft.removed = [...draft.removed, line.label]"
                />
              </li>
            </ul>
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
          v-if="messages.data.value"
          aria-labelledby="voice-mine"
        >
          <h3
            id="voice-mine"
            class="mb-2 text-xs font-semibold tracking-wide text-muted uppercase"
          >
            Мои сообщения · {{ messages.data.value.length }}
          </h3>
          <p
            v-if="messages.data.value.length === 0"
            class="text-sm text-muted"
          >
            Пока ни одного. Напишите первое: ответ придёт сюда.
          </p>
          <ul class="flex flex-col gap-3">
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
              <template v-if="!isVisit && draft.replies.get(message.id)">
                <UButton
                  v-if="isFolded(message)"
                  label="Дописать…"
                  color="neutral"
                  variant="link"
                  size="xs"
                  class="self-start text-muted"
                  @click="unfolded.add(message.id)"
                />
                <Composer
                  v-else
                  compact
                  :letter="draft.replies.get(message.id)!"
                  :person="summary.data.value?.person"
                  :can-attach="canAttach"
                  :autofocus="unfolded.has(message.id)"
                  :label="`Дописать к сообщению ${momentWords(message.at)}`"
                  placeholder="Дописать…"
                  @send="reply(message)"
                />
              </template>
            </li>
          </ul>
        </section>
      </div>
    </template>
  </USlideover>
</template>
