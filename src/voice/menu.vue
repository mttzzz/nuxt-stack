<script lang="ts">
import { shallowReactive } from 'vue'

/* What «О какой странице» offers. Of the module, not of a menu: a phone draws the menu anew at every opening. */
const trail = shallowReactive({ here: '', before: '' })
const visited = new Map<string, string>()
/* The address whose `?voice=` a menu has taken: a phone has a second menu in the drawer. */
let taken = ''
/* The panel that was open in a menu taken away a moment ago: a portal that builds its sidebar anew has not closed it. */
let left: { path: string; message: number | undefined; isBrought: boolean } | undefined
</script>

<script setup lang="ts">
/* THE TWO LINES OF VOICE at the bottom of a sidebar: «Что нового» and the chat with the team, with their dots. Only they are in the first
   screen: the card and the panel come from the network when they are first wanted. */

import { useRoute, useRouter } from 'nuxt/app'
import {
  type Component,
  computed,
  markRaw,
  type MaybeRefOrGetter,
  onBeforeMount,
  onBeforeUnmount,
  onMounted,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue'

import { UButton, UPopover, UTooltip } from '#components'
import { title } from '#nuxt-stack/voice/chat'

import { SayIcon, SparklesIcon } from '../icons.ts'
import {
  answerOpenVoice,
  isNewsUnseen,
  openVoice,
  reachableNews,
  reachableTotal,
  useVoiceSeen,
  useVoiceSummary,
  type VoicePage,
  voicePageOf,
} from './client.ts'
import { clockWords } from './clock.ts'
import { recording } from './recording-state.ts'
import { CARDS, type VoiceAttachment } from './types.ts'

const {
  collapsed = false,
  bar = false,
  pages,
  attach = undefined,
  feed = '/updates',
  greeting = undefined,
} = defineProps<{
  collapsed?: boolean
  /** In a header instead of a sidebar: two icons in a row. */
  bar?: boolean
  pages: readonly VoicePage[]
  attach?: MaybeRefOrGetter<readonly VoiceAttachment[]> | undefined
  feed?: string
  /** A sentence of the portal's own in the greeting of an empty chat: what is written elsewhere. */
  greeting?: string | undefined
}>()

const isIcon = computed(() => collapsed || bar)
const tipSide = computed(() => (bar ? 'bottom' : 'right'))

const route = useRoute()
const router = useRouter()
const summary = useVoiceSummary()
const markSeen = useVoiceSeen()

const news = computed(() => reachableNews(summary.data.value?.news ?? [], pages))
const total = computed(() => reachableTotal(summary.data.value?.totals ?? [], pages))
const seen = computed(() => summary.data.value?.seen ?? null)
const unseen = computed(() => news.value.filter((entry) => isNewsUnseen(entry, seen.value)).length)
/* Three at least, up to `CARDS` while there is something unread. An open card gets no shorter: read elsewhere meanwhile, it would move away
   from under a finger, and the press beside it would close it. */
const least = shallowRef(3)
const entries = computed(() => news.value.slice(0, Math.min(Math.max(unseen.value, least.value), CARDS)))
const hasAnswer = computed(() => (summary.data.value?.unread ?? 0) > 0)

/* A part that is not in the first screen: asked for when wanted, again if that failed. */
function part(load: () => Promise<{ default: Component }>) {
  let asked: Promise<void> | undefined
  const own = shallowReactive({
    component: undefined as Component | undefined,
    isLoading: false,
    isFailed: false,
    want(): Promise<void> {
      asked ??= (async () => {
        own.isLoading = true
        own.isFailed = false
        try {
          own.component = markRaw((await load()).default)
        } catch {
          own.isFailed = true
          asked = undefined
        } finally {
          own.isLoading = false
        }
      })()
      return asked
    },
  })
  return own
}
const card = part(() => import('./news-card.vue'))
const panel = part(() => import('./panel.vue'))

/* Beside the menu on a wide screen, above it on a narrow one, where the menu takes most of the width. */
const place = shallowRef<{ side: 'top' | 'right' | 'bottom'; align: 'start' | 'end'; sideOffset: number }>()
function choosePlace(): void {
  if (bar) {
    place.value = { side: 'bottom', align: 'end', sideOffset: 8 }
    return
  }
  place.value = matchMedia('(max-width: 1023px)').matches
    ? { side: 'top', align: 'start', sideOffset: 8 }
    : { side: 'right', align: 'end', sideOffset: 20 }
}

const isCardOpen = shallowRef(false)
/* Closing marks what the card has shown; a card that never drew it marks nothing. */
function closeCard(): void {
  if (!isCardOpen.value) return
  isCardOpen.value = false
  const [newest] = news.value
  if (card.component !== undefined && newest !== undefined) void markSeen(newest.version)
}
/* The card opens with what it says: grown after opening, it would run off the screen before it is moved. */
async function setCard(open: boolean): Promise<void> {
  if (!open) {
    closeCard()
    return
  }
  choosePlace()
  const at = route.path
  await card.want()
  if (route.path !== at) return
  least.value = Math.max(unseen.value, 3)
  isCardOpen.value = true
}
onBeforeUnmount(closeCard)

/* A narrow sidebar cuts the words of the second line: then a tooltip has them whole. */
const isCut = shallowRef(false)
function measure({ currentTarget }: Event): void {
  const words = currentTarget instanceof Element ? currentTarget.querySelector('[data-voice-words]') : null
  isCut.value = words !== null && words.scrollWidth > words.clientWidth
}

/* A recording goes on with the panel shut: the line says so and opens the panel. */
const said = computed(() => (recording.value ? clockWords(recording.value.seconds) : undefined))
const sayName = computed(() => {
  if (said.value !== undefined) return `${title}: идёт запись`
  return hasAnswer.value ? `${title}: есть ответ` : title
})

const isPanelOpen = shallowRef(false)
const target = shallowRef<number>()
const sayButton = useTemplateRef<{ $el: HTMLElement }>('say')
/* Where the focus goes back to; after `openVoice`, to what had it before. */
const opener = shallowRef<HTMLElement>()
/* Opened by `openVoice` (a letter's link too): the panel stays through the portal's own redirects. The person leaves by a link or through the
   history. */
let isBrought = false
function openPanel(message?: number): void {
  choosePlace()
  target.value = message
  isPanelOpen.value = true
  void panel.want()
}
function openFromLine(message?: number): void {
  isBrought = false
  opener.value = sayButton.value?.$el
  openPanel(message)
}
function bring(message?: number): void {
  isBrought = true
  opener.value = undefined
  openPanel(message)
}
function leave(event: Event): void {
  if (event.type === 'popstate' || (event.target instanceof Element && event.target.closest('a[href]')))
    isBrought = false
}

watch(
  () => route.fullPath,
  (address) => {
    if (address === trail.here) return
    const page = voicePageOf(address, pages)
    if (page) visited.set(page.to, address)
    if (trail.here && voicePageOf(trail.here, pages) !== page) trail.before = trail.here
    trail.here = address
  },
  { immediate: true },
)
/* A link of the panel or of the card leads away. */
watch(
  () => route.path,
  () => {
    closeCard()
    if (!isBrought) isPanelOpen.value = false
  },
)

/* `?voice=<id>`: the way of a letter or a Telegram notice to a message. The panel opens, the parameter goes. Before the mount: a redirect the
   page starts once it is drawn then comes after this replace and cancels it, not the other way round. */
let stopAnswering: (() => void) | undefined
onBeforeMount(() => {
  stopAnswering = answerOpenVoice({
    open: bring,
    isShown: () => {
      const line = sayButton.value?.$el
      /* A drawer on its way out takes its menu along. */
      return line !== undefined && line.getClientRects().length > 0 && !line.closest('[role=dialog][data-state=closed]')
    },
  })
  window.addEventListener('click', leave, true)
  window.addEventListener('popstate', leave)
  watch(
    () => route.fullPath,
    async () => {
      const voice = route.query['voice']
      if (typeof voice !== 'string' || taken === route.fullPath) return
      taken = route.fullPath
      const { voice: _, ...query } = route.query
      const replaced = router.replace({ path: route.path, query, hash: route.hash })
      openVoice(Number(voice) || undefined)
      await replaced
      taken = ''
    },
    { immediate: true },
  )
})
onMounted(() => {
  if (left?.path !== route.path) return
  const { message, isBrought: wasBrought } = left
  left = undefined
  if (wasBrought) bring(message)
  else openFromLine(message)
})
onBeforeUnmount(() => {
  stopAnswering?.()
  if (isPanelOpen.value) {
    const own = { path: route.path, message: target.value, isBrought }
    left = own
    /* The new menu comes in the same breath, or it is another one. A drawer that closed under the panel leaves the menu of the page: it
       takes the panel over. */
    setTimeout(() => {
      if (left !== own) return
      left = undefined
      openVoice(own.message)
    })
  }
  window.removeEventListener('click', leave, true)
  window.removeEventListener('popstate', leave)
})
</script>

<template>
  <!-- The drawer of a phone has a line above its footer already. -->
  <div
    :class="
      bar
        ? 'flex flex-none items-center gap-1'
        : 'flex w-full min-w-0 flex-col gap-0.5 border-t border-default pt-2 in-[[role=dialog]]:border-t-0 in-[[role=dialog]]:pt-0'
    "
    data-nuxt-stack-voice
  >
    <UPopover
      :open="isCardOpen"
      :content="place"
      @update:open="setCard"
    >
      <UTooltip
        text="Что нового"
        :content="{ side: tipSide }"
        :disabled="!isIcon || isCardOpen"
      >
        <!-- The size of the menu's own links, whatever a project gives its buttons. Quiet at rest; muted words are too pale on the ground of
             a hover. -->
        <UButton
          :loading="card.isLoading"
          :icon="SparklesIcon"
          size="md"
          class="relative text-muted hover:text-default aria-expanded:bg-elevated aria-expanded:text-default pointer-coarse:min-h-(--press)"
          :class="[
            isIcon ? 'justify-center' : 'justify-start',
            bar && 'pointer-coarse:min-w-(--press)',
            collapsed && 'pointer-coarse:after:absolute pointer-coarse:after:inset-y-0 pointer-coarse:after:-inset-x-1',
          ]"
          :square="isIcon"
          :aria-label="unseen ? 'Что нового: есть непрочитанное' : 'Что нового'"
          color="neutral"
          variant="ghost"
          :block="!bar"
          data-voice-line="news"
        >
          <span
            v-if="!isIcon"
            class="truncate"
          >
            Что нового
          </span>
          <span
            v-if="unseen"
            class="size-1.5 shrink-0 rounded-full bg-primary"
            :class="[
              isIcon ? 'absolute top-1 right-1' : 'ms-auto',
              bar && 'pointer-coarse:top-2 pointer-coarse:right-2',
            ]"
            data-voice-dot
          />
        </UButton>
      </UTooltip>
      <template #content>
        <p
          v-if="card.isFailed"
          class="w-64 p-3 text-sm text-error"
          role="alert"
        >
          Не открылось: нет связи. Обновите страницу, когда она вернётся.
        </p>
        <component
          :is="card.component"
          v-else
          :entries="entries"
          :seen="seen"
          :total="total"
          :feed="feed"
          :is-loading="summary.isPending.value"
          :is-failed="summary.data.value === undefined && summary.isError.value"
          @pick="closeCard"
          @retry="summary.refetch()"
        />
      </template>
    </UPopover>
    <!-- Only words when the panel did not come from the network. -->
    <UPopover
      :open="isPanelOpen && panel.isFailed"
      :content="place"
      @update:open="(open: boolean) => open || (isPanelOpen = false)"
    >
      <UTooltip
        :text="said === undefined ? title : `Идёт запись ${said}`"
        :content="{ side: tipSide }"
        :disabled="!(isIcon || isCut) || isPanelOpen"
      >
        <UButton
          ref="say"
          :icon="isIcon && said !== undefined ? undefined : SayIcon"
          size="md"
          class="relative text-muted hover:text-default pointer-coarse:min-h-(--press)"
          :class="[
            isIcon ? 'justify-center' : 'justify-start',
            bar && 'pointer-coarse:min-w-(--press)',
            collapsed && 'pointer-coarse:after:absolute pointer-coarse:after:inset-y-0 pointer-coarse:after:-inset-x-1',
          ]"
          :square="isIcon"
          :loading="panel.isLoading"
          :aria-label="sayName"
          color="neutral"
          variant="ghost"
          :block="!bar"
          data-voice-line="say"
          @click="openFromLine()"
          @pointerenter="measure"
          @focus="measure"
        >
          <span
            v-if="!isIcon"
            class="truncate"
            data-voice-words
          >
            {{ title }}
          </span>
          <!-- Where there is no room for the icon, the red dot stands over the time. -->
          <span
            v-if="said !== undefined"
            class="flex shrink-0 items-center text-default tabular-nums"
            :class="isIcon ? 'flex-col gap-0.5 text-[10px] leading-none' : 'ms-auto gap-1.5 text-xs'"
            data-voice-recording
          >
            <span class="size-2 rounded-full bg-error" />
            {{ said }}
          </span>
          <span
            v-else-if="hasAnswer"
            class="size-1.5 shrink-0 rounded-full bg-primary"
            :class="[
              isIcon ? 'absolute top-1 right-1' : 'ms-auto',
              bar && 'pointer-coarse:top-2 pointer-coarse:right-2',
            ]"
            data-voice-dot
          />
        </UButton>
      </UTooltip>
      <template #content>
        <p
          class="w-64 p-3 text-sm text-error"
          role="alert"
        >
          Не открылось: нет связи. Обновите страницу, когда она вернётся.
        </p>
      </template>
    </UPopover>
    <component
      :is="panel.component"
      v-if="panel.component"
      v-model:open="isPanelOpen"
      :greeting="greeting"
      :pages="pages"
      :attach="attach"
      :feed="feed"
      :before="trail.before"
      :visited="visited"
      :opener="opener"
      :target="target"
    />
  </div>
</template>
