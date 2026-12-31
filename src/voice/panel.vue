<script setup lang="ts">
/* THE CHAT with the portal's team. The person's messages and the replies to them are one feed, and what is written
   goes where the person is talking (`chat.ts`). The page stays in sight beside it. The menu takes it from the network only when it is first
   wanted. */

import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { useAppConfig, useRoute, useRuntimeConfig } from 'nuxt/app'
import {
  computed,
  type MaybeRefOrGetter,
  nextTick,
  onBeforeUnmount,
  shallowRef,
  toValue,
  useTemplateRef,
  watch,
} from 'vue'

import { UButton, UIcon, UPopover, USlideover } from '#components'
import { title } from '#nuxt-stack/voice/chat'

import { createFailureText } from '../errors/index.ts'
import { rememberSaid } from '../errors/said.ts'
import { hasKeys } from '../has-keys.ts'
import { OWN_VISIT } from '../people/visit.ts'
import { useRealtimeState } from '../realtime/client/state.ts'
import About, { type AttachedLine } from './about.vue'
import BubbleRow from './bubble.vue'
import { type Bubble, destinationOf, faceOf, feedRows, firstUnread, lastSaid, quoteWords } from './chat.ts'
import { request, useVoiceSummary, voiceKeys, type VoicePage, voicePageOf } from './client.ts'
import Composer from './composer.vue'
import { pillWords } from './dates.ts'
import {
  addFiles,
  discard,
  draftOf,
  headOf,
  isFileDrag,
  type Outgoing,
  pastedFiles,
  retry,
  rewrite,
  send as sendDraft,
  settle,
} from './draft.ts'
import { ReplyIcon, ScreenIcon, TagIcon } from './icons.ts'
import { canRecord } from './recorder.ts'
import { useSlow } from './slow.ts'
import { CONTEXT_MAX, LIVE, type VoiceAttachment, type VoiceMessage, type VoiceSummary } from './types.ts'

const {
  pages,
  attach = undefined,
  feed,
  greeting: portalWords = undefined,
  before = '',
  visited,
  opener = undefined,
  target = undefined,
} = defineProps<{
  pages: readonly VoicePage[]
  attach?: MaybeRefOrGetter<readonly VoiceAttachment[]> | undefined
  feed: string
  /** The portal's own sentence of the greeting. */
  greeting?: string | undefined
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

/* While the panel is open and the tab in sight, the messages are read again this often, unless live messages tell of every change: four times a minute, the most a page at rest may
   read one address (`nuxt-stack inspect`). */
const POLL_MS = 15_000

const route = useRoute()
const config = useRuntimeConfig()
const client = useQueryClient()
const { icons } = useAppConfig().ui
const failureText = createFailureText()
/* A finger's screen: a focus the person did not ask for raises the keyboard over the panel. */
const isTouch = !hasKeys()

const summary = useVoiceSummary()
const isVisit = computed(() => summary.data.value?.isVisit === true)
const canAttach = computed(() => summary.data.value?.hasFiles === true && !isVisit.value)
const isRecordable = canRecord()
const team = computed(() => summary.data.value?.team ?? 'Команда портала')
const face = computed(() => faceOf(team.value))
/* Not a `computed`: taking a draft restores and keeps it. */
const draft = shallowRef(draftOf(summary.data.value?.person))
watch(
  () => summary.data.value?.person,
  (person) => {
    draft.value = draftOf(person)
  },
)

const realtime = useRealtimeState()
const isTold = computed(() => realtime.value.is === 'live' && summary.data.value?.isTold === true)
const messages = useQuery({
  queryKey: voiceKeys.messages,
  queryFn: ({ signal }) => request<VoiceMessage[]>('/api/voice/messages', { signal }),
  enabled: isOpen,
  refetchInterval: computed(() => (isTold.value ? false : POLL_MS)),
  refetchOnMount: 'always',
  meta: { ownFailure: true, live: [LIVE.messages] },
})
const list = computed(() => messages.data.value ?? [])
/* What an earlier visit has left joins the queue a moment later. */
watch([list, draft, () => draft.value.queue.items.length], ([now, { queue }]) => settle(queue, now, client), {
  immediate: true,
})

/* «О СТРАНИЦЕ»: the one on the screen, the one before, the menu, the whole portal. */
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
const aboutPage = computed(() => pages.find(({ to }) => to === about.value)?.label)

/* The address with its query: whoever answers opens the same picture. */
function address(): string {
  const full = about.value === WHOLE || about.value === here.value?.to ? route.fullPath : visited.get(about.value)
  const seen = full ?? about.value
  return seen.length > 500 ? seen.split(/[?#]/u, 1)[0]!.slice(0, 500) : seen
}

/* What attaches itself to a new message: what is on the screen at the opening of the panel. The portal's lines describe the page on the
   screen: with another page chosen, or the whole portal, they do not go. A screen that is no page of the menu and has none before it is the
   whole portal itself. */
const collected = shallowRef<{ page: readonly AttachedLine[]; own: readonly AttachedLine[] }>({ page: [], own: [] })
const isAboutScreen = computed(() => about.value === (here.value?.to ?? (back.value ? undefined : WHOLE)))
const shown = computed(() =>
  [...(isAboutScreen.value ? collected.value.page : []), ...collected.value.own].filter(
    ({ label }) => !draft.value.removed.includes(label),
  ),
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
/* A redirect of the portal changes the screen under an open panel: what attaches itself is taken from the screen that stays. */
watch(
  () => route.path,
  () => {
    if (isOpen.value) collect()
  },
)

/* Whether the end of the feed is in sight, and the sizes of the feed that was judged at. */
let isStuck = true
let measured = ''
/* At an opening: the message of a letter, or the first unread reply, until the fresh list is here or the person moves. */
let looking: { at: string | undefined } | undefined

/* WHERE THE WORDS GO. */
/* The message a letter has led to, until something is sent. */
const letter = shallowRef<number>()
function circumstances() {
  return {
    quote: draft.value.quote,
    letter: list.value.some(({ id }) => id === letter.value) ? letter.value : undefined,
    isSending: draft.value.queue.items.length > 0,
    last: lastSaid(list.value),
    page: here.value?.label,
    now: Date.now(),
  }
}
const isNewMessage = computed(() => {
  /* Every look at the server moves «an hour ago». */
  void messages.dataUpdatedAt.value
  return destinationOf(circumstances()) === 'new'
})

function send(): void {
  if (isVisit.value) return
  const given = circumstances()
  const to = destinationOf(given)
  const alone = destinationOf({ ...given, isSending: false })
  const data = messages.data.value
  sendDraft(
    draft.value,
    {
      to,
      otherwise: alone === 'follow' ? 'new' : alone,
      about: {
        page: aboutPage.value ?? 'Весь портал',
        path: address(),
        context: shown.value.map(({ icon, label, value }) => ({ ...(icon !== undefined && { icon }), label, value })),
      },
      after: data && {
        message: Math.max(0, ...data.map(({ id }) => id)),
        reply: Math.max(0, ...data.flatMap(({ replies }) => replies.map(({ id }) => id))),
      },
    },
    client,
  )
  letter.value = undefined
  looking = undefined
  isStuck = true
  void nextTick(toEnd)
}

/* THE FEED, and where it stands. What comes while the end is in sight keeps it there; otherwise the button «вниз» counts it. */
const unreadFrom = shallowRef<string>()
const rows = computed(() => feedRows(list.value, draft.value.queue.items, unreadFrom.value))
const isBlocked = computed(() => headOf(draft.value.queue)?.isFailed === true)

const scroller = useTemplateRef<HTMLElement>('scroller')
const content = useTemplateRef<HTMLElement>('content')
const isAway = shallowRef(false)
const arrived = shallowRef(0)

const rowOf = (key: string): HTMLElement | null | undefined =>
  scroller.value?.querySelector<HTMLElement>(`[data-voice-row="${key}"]`)

const sizesOf = (view: HTMLElement): string => `${view.clientWidth} ${view.clientHeight} ${view.scrollHeight}`
/* Where the feed stands now. */
function judge(): void {
  const view = scroller.value
  if (!view) return
  measured = sizesOf(view)
  isStuck = view.scrollHeight - view.clientHeight - view.scrollTop < 32
  isAway.value = !isStuck
  if (isStuck) arrived.value = 0
}
/* A scroll that comes with a change of the sizes is the layout's (a turned phone, the keyboard): it says nothing about where the person
   wants to be, and the observer of the sizes, which runs after it, puts the feed there. */
function scrolled(): void {
  const view = scroller.value
  if (view && sizesOf(view) === measured) judge()
}
function toEnd(): void {
  const view = scroller.value
  if (!view) return
  view.scrollTop = view.scrollHeight
  judge()
}
function place(): void {
  const view = scroller.value
  if (!view || !looking) return
  const mark = rowOf(looking.at ?? 'unread')
  if (!mark) return toEnd()
  view.scrollTop = mark.offsetTop - 8
  judge()
}
function follow(): void {
  if (looking) place()
  else if (isStuck) toEnd()
  else judge()
}
const touched = (): void => {
  looking = undefined
}

/* Pictures, transcripts and the field below change the heights: the feed stays where it stood. */
let sizes: ResizeObserver | undefined
watch([scroller, content], ([view, inner]) => {
  sizes?.disconnect()
  if (!view || !inner) return
  sizes = new ResizeObserver(follow)
  sizes.observe(view)
  sizes.observe(inner)
})
onBeforeUnmount(() => sizes?.disconnect())

/* Where a quote leads: its bubble comes into sight and shows itself for a moment. */
const highlighted = shallowRef<string>()
let fade: ReturnType<typeof setTimeout> | undefined
function jump(key: string): void {
  const view = scroller.value
  const mark = rowOf(key)
  if (!view || !mark) return
  touched()
  view.scrollTop = mark.offsetTop - (view.clientHeight - mark.offsetHeight) / 2
  judge()
  highlighted.value = key
  clearTimeout(fade)
  fade = setTimeout(() => {
    highlighted.value = undefined
  }, 1_500)
}
onBeforeUnmount(() => clearTimeout(fade))

/* READ: only the replies that have been on the screen. The dot of the menu follows the list at once. */
const marked = new Set<number>()
let observer: IntersectionObserver | undefined

function countUnread(): void {
  const data = messages.data.value
  if (!data || isVisit.value) return
  const unread = data
    .flatMap(({ replies }) => replies)
    .filter((reply) => reply.isUnread === true && !marked.has(reply.id)).length
  client.setQueryData<VoiceSummary>(voiceKeys.summary, (now) =>
    now && now.unread !== unread ? { ...now, unread } : now,
  )
}
async function markRead(replies: number[]): Promise<void> {
  for (const id of replies) marked.add(id)
  countUnread()
  try {
    await request('/api/voice/messages/read', { method: 'POST', body: { replies } })
  } catch (error) {
    /* Nobody asked for this write: nothing speaks of it, the next look at them tries again. */
    rememberSaid(error)
    for (const id of replies) marked.delete(id)
    countUnread()
  }
}
function watchUnread(): void {
  observer?.disconnect()
  const view = scroller.value
  if (!view || isVisit.value) return
  observer = new IntersectionObserver(
    (entries) => {
      const seen = entries
        .filter(({ isIntersecting }) => isIntersecting)
        .map(({ target: element }) => Number(element.getAttribute('data-voice-unread')))
        .filter((id) => !marked.has(id))
      if (seen.length > 0) void markRead(seen)
    },
    { root: view },
  )
  for (const element of view.querySelectorAll('[data-voice-unread]')) observer.observe(element)
}
watch(
  [rows, scroller, isVisit],
  () => {
    follow()
    watchUnread()
  },
  { flush: 'post' },
)
onBeforeUnmount(() => observer?.disconnect())

/* What is new in the list since it was last read. */
const announced = shallowRef('')
let known: Set<number> | undefined
const teamReplies = (data: readonly VoiceMessage[]) =>
  data.flatMap((message) => message.replies).filter((reply) => reply.from === 'team')
watch(
  () => messages.data.value,
  (data) => {
    if (!data) return
    if (looking) unreadFrom.value ??= firstUnread(data, marked)
    const replies = teamReplies(data)
    const fresh = known && !looking ? replies.filter(({ id }) => !known!.has(id)) : []
    known = new Set(replies.map(({ id }) => id))
    countUnread()
    const newest = fresh.toSorted((one, other) => one.id - other.id).at(-1)
    if (!newest) return
    if (!isStuck) arrived.value += fresh.length
    announced.value = `Новое сообщение: ${quoteWords(newest)}`
  },
  { immediate: true },
)
watch(
  () => messages.isFetching.value,
  async (isFetching) => {
    if (isFetching || !looking || messages.data.value === undefined) return
    await nextTick()
    place()
    looking = undefined
  },
  { flush: 'post' },
)

watch(
  [isOpen, () => target],
  ([open]) => {
    if (!open) return
    collect()
    const now = draft.value
    /* Nothing written yet: the choices made about it are forgotten. */
    if (now.field.text === '' && now.field.files.length === 0 && now.queue.items.length === 0) {
      Object.assign(now, { about: undefined, removed: [], quote: undefined })
    }
    letter.value = target
    arrived.value = 0
    announced.value = ''
    isStuck = true
    looking = { at: target === undefined ? undefined : `m${target}` }
    /* What is kept from before stands until the fresh list; a first mounting reads it itself. */
    const data = messages.data.value
    unreadFrom.value = data && firstUnread(data, marked)
    known = data && new Set(teamReplies(data).map(({ id }) => id))
    if (data) void messages.refetch({ cancelRefetch: false })
  },
  { immediate: true },
)

/* A bubble of a finger's screen: a press on it offers to answer it and to copy its words. */
const pressed = shallowRef<{ bubble: Bubble; element: HTMLElement }>()
const composer = useTemplateRef<InstanceType<typeof Composer>>('composer')
function answerTo(bubble: Bubble): void {
  pressed.value = undefined
  const { topic, own, side, key } = bubble
  if (topic === undefined || own === undefined) return
  draft.value.quote = { topic, quoted: own, side, key, words: quoteWords(bubble) }
  if (!isTouch) composer.value?.focus()
}
/* The button that was pressed goes away with the failure, and the focus with it. */
const toField = (): void => void (isTouch || composer.value?.focus())
function retryHead(): void {
  retry(draft.value.queue, client)
  toField()
}
function edit(item: Outgoing): void {
  rewrite(draft.value, item, client)
  toField()
}
function giveUp(item: Outgoing): void {
  discard(draft.value.queue, item, client)
  toField()
}
const textOf = ({ text, files }: Bubble): string =>
  text || files.flatMap((file) => file.recording?.transcript || []).join('\n')
function copy(words: string): void {
  pressed.value = undefined
  void navigator.clipboard?.writeText(words).catch(() => {})
}

const isSlow = useSlow(() => isOpen.value && messages.isPending.value && !messages.isError.value)
const trouble = computed(() => {
  if (messages.data.value === undefined && messages.isError.value) {
    return failureText(messages.error.value, { fallback: 'Не удалось загрузить переписку' })
  }
  if (summary.isError.value && summary.data.value === undefined) return 'Не удалось загрузить: файл пока не приложить'
  return isSlow.value ? 'Сервер не отвечает дольше обычного, переписка ещё не загрузилась' : undefined
})
function readAgain(): void {
  void messages.refetch()
  void summary.refetch()
}

/* The greeting of an empty chat is drawn by the tab and goes nowhere near the server. */
const isEmpty = computed(() => messages.data.value !== undefined && rows.value.length === 0)
const greeting = computed(() => {
  const ways = isRecordable ? ' Можно текстом, голосом или скриншотом.' : ' Можно текстом или скриншотом.'
  return `Здравствуйте! Что неудобно или чего не хватает?${canAttach.value ? ways : ''} Ответим здесь же.${portalWords ? ` ${portalWords}` : ''}`
})

/* FILES dropped or pasted anywhere on the panel go to the field. */
function add(files: Iterable<File>): void {
  addFiles(draft.value.field, files)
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

/* On a phone held sideways the head gives its room to the feed: the keyboard leaves a strip of the screen. */
const slideover = {
  content: 'max-w-md',
  header:
    'relative min-h-15 gap-0 py-2 ps-15 pe-14 sm:ps-15 sm:pe-14 [@media(max-height:32rem)]:min-h-0 [@media(max-height:32rem)]:py-1.5',
  wrapper: 'min-w-0',
  title: 'text-base/5 wrap-anywhere',
  description: 'mt-0 text-xs/4 [@media(max-height:32rem)]:sr-only',
  close: 'top-3 [@media(max-height:32rem)]:top-1',
  body: 'flex min-h-0 flex-col overflow-hidden bg-elevated p-0 sm:p-0 dark:bg-default',
  footer: 'block border-t border-default p-2 sm:p-2',
}

const events = {
  onOpenAutoFocus(event: Event) {
    event.preventDefault()
    const sheet = event.target as HTMLElement
    const textarea = sheet.querySelector('textarea')
    if (!isTouch && textarea) textarea.focus()
    else sheet.focus()
  },
  onCloseAutoFocus(event: Event) {
    if (!opener?.isConnected) return
    event.preventDefault()
    opener.focus()
  },
  /* The quote goes first, the panel at the next press. */
  onEscapeKeyDown(event: Event) {
    if (!draft.value.quote) return
    event.preventDefault()
    draft.value.quote = undefined
  },
  onPaste,
  onDragover,
  onDrop,
}
</script>

<template>
  <USlideover
    v-model:open="isOpen"
    :title="team"
    description="Что мешает или чего не хватает"
    :close="{ 'aria-label': 'Закрыть' }"
    :content="events"
    :ui="slideover"
  >
    <template #title>
      <span
        class="bg-primary-700 absolute start-3 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center rounded-full text-base font-bold text-white [@media(max-height:32rem)]:size-7 [@media(max-height:32rem)]:text-sm"
        aria-hidden="true"
      >
        {{ face }}
      </span>
      <span class="sr-only">{{ title }}. </span>{{ team }}
    </template>

    <template #body>
      <div class="relative flex min-h-0 flex-1 flex-col">
        <div
          ref="scroller"
          class="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-2.5"
          data-voice-scroller
          @scroll.passive="scrolled"
          @wheel.passive="touched"
          @touchstart.passive="touched"
          @pointerdown="touched"
          @keydown="touched"
        >
          <div
            ref="content"
            class="flex min-h-full flex-col justify-end py-2"
          >
            <div
              v-if="trouble"
              role="alert"
              class="text-error not-dark:text-error-700 flex flex-wrap items-center justify-center gap-2 py-2 text-sm"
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
            <p
              v-else-if="messages.isPending.value"
              role="status"
              class="text-toned self-center py-2 text-sm"
            >
              Загружаю…
            </p>
            <ol
              v-if="rows.length"
              class="flex flex-col"
              aria-label="Переписка"
            >
              <template
                v-for="row in rows"
                :key="row.key"
              >
                <li
                  v-if="row.kind === 'day'"
                  class="mt-3 flex justify-center"
                  data-voice-day
                >
                  <span class="bg-accented/60 text-toned rounded-full px-3 py-0.5 text-xs font-semibold">
                    {{ pillWords(row.day) }}
                  </span>
                </li>
                <li
                  v-else-if="row.kind === 'taken'"
                  class="text-toned mt-2 text-center text-xs"
                  data-voice-taken
                >
                  Взяли в работу
                </li>
                <li
                  v-else-if="row.kind === 'unread'"
                  class="text-primary not-dark:text-primary-800 before:bg-primary/40 after:bg-primary/40 mt-3 flex items-center gap-2 text-xs font-semibold before:h-px before:flex-1 after:h-px after:flex-1"
                  data-voice-row="unread"
                >
                  Новые сообщения
                </li>
                <BubbleRow
                  v-else
                  :bubble="row"
                  :team="team"
                  :face="face"
                  :feed="feed"
                  :is-touch="isTouch"
                  :can-reply="!isVisit && row.own !== undefined"
                  :is-blocked="isBlocked && row.outgoing !== undefined && !row.outgoing.isFailed"
                  :is-highlighted="highlighted === row.key"
                  @reply="answerTo(row)"
                  @press="(element) => (pressed = { bubble: row, element })"
                  @jump="jump"
                  @retry="retryHead"
                  @rewrite="edit(row.outgoing!)"
                  @discard="giveUp(row.outgoing!)"
                />
              </template>
            </ol>
            <div
              v-if="isEmpty"
              class="flex items-end gap-1.5"
              data-voice-greeting
            >
              <span
                class="bg-primary-700 flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                aria-hidden="true"
              >
                {{ face }}
              </span>
              <p
                class="bg-default dark:bg-elevated text-highlighted max-w-[82%] rounded-2xl rounded-es-sm px-3 py-1.5 text-sm/5 shadow-xs"
              >
                <span class="sr-only">{{ team }}: </span>{{ greeting }}
              </p>
            </div>
          </div>
        </div>
        <UButton
          v-if="isAway"
          :aria-label="arrived ? `Вниз, новых: ${arrived}` : 'Вниз'"
          color="neutral"
          variant="outline"
          square
          class="absolute end-3 bottom-2 rounded-full shadow-md"
          data-voice-down
          @click="toEnd"
        >
          <UIcon
            :name="icons.arrowDown"
            class="size-5 shrink-0"
          />
          <span
            v-if="arrived"
            class="bg-primary-700 absolute -top-2 -end-1 min-w-4 rounded-full px-1 text-[11px]/4 font-semibold text-white tabular-nums"
          >
            {{ arrived }}
          </span>
        </UButton>
        <p
          class="sr-only"
          role="status"
        >
          {{ announced }}
        </p>
      </div>

      <UPopover
        :open="pressed !== undefined"
        :reference="pressed?.element"
        :content="{ side: 'top', align: 'center', onCloseAutoFocus: (event: Event) => event.preventDefault() }"
        @update:open="(open: boolean) => open || (pressed = undefined)"
      >
        <template #content>
          <div
            v-if="pressed"
            class="flex flex-col p-1"
            data-voice-menu
          >
            <UButton
              :icon="ReplyIcon"
              label="Ответить"
              color="neutral"
              variant="ghost"
              class="justify-start"
              @click="answerTo(pressed.bubble)"
            />
            <UButton
              v-if="textOf(pressed.bubble)"
              :icon="icons.copy"
              label="Скопировать текст"
              color="neutral"
              variant="ghost"
              class="justify-start"
              @click="copy(textOf(pressed.bubble))"
            />
          </div>
        </template>
      </UPopover>
    </template>

    <template #footer>
      <p
        v-if="isVisit"
        class="text-default px-2 py-1 text-sm"
        role="note"
      >
        {{ OWN_VISIT }}
      </p>
      <Composer
        v-else
        ref="composer"
        :field="draft.field"
        :person="summary.data.value?.person"
        :can-attach="canAttach"
        :quote="draft.quote"
        :team="team"
        @send="send"
        @unquote="draft.quote = undefined"
        @jump="jump"
      >
        <template #above>
          <About
            v-if="isNewMessage"
            v-model="about"
            :choices="choices"
            :page="aboutPage"
            :lines="shown"
            @remove="(label) => (draft.removed = [...draft.removed, label])"
          />
        </template>
      </Composer>
    </template>
  </USlideover>
</template>
