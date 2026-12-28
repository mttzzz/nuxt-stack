<script lang="ts">
import { defineAsyncComponent } from 'vue'

import ChatFrame from './chat-frame.vue'

/* Without `chat` nothing of `/voice` is loaded, and without `stack.voice` nothing of it is even built. */
const ChatTile = defineAsyncComponent({
  loader: () => import('#nuxt-stack/profile-chat'),
  loadingComponent: ChatFrame,
  delay: 0,
  /* A page of Nuxt stands inside `<Suspense>`, which would show nothing in the place of the frame: the tiles would be laid out for a chat
     of no height. */
  suspensible: false,
})
</script>

<script setup lang="ts">
/* THE BOARD: the person on top, the chat beside, the sections as tiles. It is content only and measures its own box, so a portal puts it
   into a page, a slideover or a window. Where everything stands is found by `pack` from the measured heights when the page opens and when
   its width or its set of sections changes, never while the person works: a cured request does not move its tile. */

import {
  computed,
  type Directive,
  onBeforeUnmount,
  onMounted,
  shallowReactive,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue'

import { UAlert } from '#components'

import { isVisiting } from '../access/client/store.ts'
import { EyeIcon } from './board-icons.ts'
import { provideProfile } from './context.ts'
import { arrange, isShown, saidBy } from './face.ts'
import {
  CHAT,
  floorsOf,
  gridOf,
  type Layout,
  type Measured,
  pack,
  PERSON,
  placesOf,
  type Size,
  widthOf,
} from './pack.ts'
import PersonHead from './person-head.vue'
import Tile from './tile.vue'
import type { ProfileAccount, ProfilePerson, ProfileSection } from './types.ts'
import { useWindow } from './use-window.ts'

const {
  person,
  sections,
  accounts = undefined,
  chat = false,
  exit = undefined,
} = defineProps<{
  person: ProfilePerson
  sections: readonly ProfileSection[]
  accounts?: readonly ProfileAccount[] | undefined
  /** The chat with the team of `/voice` stands beside the head. */
  chat?: boolean | undefined
  /** «Выйти»; absent on an «enter as» visit. */
  exit?: (() => unknown) | undefined
}>()
const account = defineModel<string>('account')
defineSlots<Record<`row-${string}`, (props: { isTile: boolean }) => unknown>>()

const isVisit = computed(isVisiting)
const context = provideProfile(
  isVisit,
  (id) => sections.some((section) => section.id === id && isShown(section)),
  () => person.email,
)

const shown = computed(() => sections.filter(isShown))
const byId = computed(() => new Map(shown.value.map((section) => [section.id, section])))
const isSaid = computed(() => saidBy(person))
const choices = computed(() => (accounts && accounts.length > 1 ? accounts : undefined))
const current = computed(() => account.value ?? accounts?.[0]?.id)

const root = useTemplateRef<HTMLElement>('root')
/* As wide as the board and of no height: its size changes only when the width does. */
const ruler = useTemplateRef<HTMLElement>('ruler')
const width = shallowRef(0)
const plan = shallowRef(arrange(person, sections))
const weights = computed(() => new Map(plan.value.map(({ id, weight }) => [id, weight])))
const grid = computed(() => gridOf(width.value, shown.value.length + (chat ? 1 : 0)))
const found = shallowRef<{ layout: Layout; floors: ReadonlyMap<string, number>; most: number; unit: number }>()
const heights = shallowReactive(new Map<string, number>())

const itemOf = (id: string): HTMLElement | null | undefined =>
  root.value?.querySelector<HTMLElement>(`[data-profile-item="${CSS.escape(id)}"]`)

/* The height the content of a thing asks for, at a width or at the one it has: it is drawn by its own box, so it is measured where it is,
   without the height its place gives it. */
function naturalOf(item: HTMLElement, at?: number): number {
  const { width: heldWidth, height: heldHeight } = item.style
  if (at !== undefined) item.style.width = `${at}px`
  item.style.height = ''
  const height = item.offsetHeight
  item.style.width = heldWidth
  item.style.height = heldHeight
  return height
}
function heightAt(id: string, at: number): number {
  const item = itemOf(id)
  return item ? naturalOf(item, at) : 0
}
const heightNow = (id: string): number => heights.get(id) ?? 0
function settle(): void {
  if (width.value === 0) return
  plan.value = arrange(person, sections)
  const now = grid.value
  const heightOf = (id: string, size: Size): number => heightAt(id, widthOf(size, now))
  const tiles: Measured[] = plan.value.map(({ id, isRoomy, isWide }) => ({
    id,
    isRoomy,
    isWide,
    regular: heightOf(id, 'regular'),
    wide: now.most === 3 ? heightOf(id, 'wide') : 0,
    compact: now.most === 1 ? heightOf(id, 'compact') : 0,
  }))
  const [first, second] = plan.value
  const isMain = byId.value.get(first?.id ?? '')?.isMain === true
  const hero = first?.weight === 'hero' && first.isWide ? tiles[0] : undefined
  const layout = pack({
    person: { regular: heightOf(PERSON, 'regular'), wide: now.most === 3 ? heightOf(PERSON, 'wide') : 0 },
    chat: chat ? heightOf(CHAT, 'regular') : undefined,
    hero,
    tiles: hero ? tiles.slice(1) : tiles,
    isLed: !hero && first?.weight === 'hero',
    isSecondAsking: isMain && second?.isAsking === true,
    grid: now,
  })
  /* The heights at the chosen widths, so that the first places are right before the observer has spoken. */
  for (const [id, place] of placesOf(layout, now, () => 0).places) heights.set(id, heightAt(id, place.width))
  found.value = { layout, floors: floorsOf(layout, now, heightNow), most: now.most, unit: now.unit }
}

/* A unit this close to the one the places were found for keeps them. */
const SAME = 24
function resize(): void {
  const next = ruler.value?.clientWidth ?? 0
  if (next === width.value) return
  width.value = next
  /* Hidden: what changes meanwhile cannot be measured, so the places are found anew when it is shown. */
  if (next === 0) {
    found.value = undefined
    return
  }
  const before = found.value
  if (!before || grid.value.most !== before.most || Math.abs(grid.value.unit - before.unit) > SAME) settle()
  /* The chat has a height for a phone and one for the rest, whatever it says. */
  else heights.set(CHAT, heightAt(CHAT, grid.value.unit))
}

/* What is watched has the height of its content: watching a height set here would answer to itself, which a browser reports as an error. */
const watchedIn = (item: HTMLElement): HTMLElement | null =>
  item.dataset.profileItem === PERSON ? item : item.querySelector<HTMLElement>('[data-profile-content]')
let observer: ResizeObserver | undefined
const observe = (): ResizeObserver =>
  (observer ??= new ResizeObserver((entries) => {
    for (const { target } of entries) {
      if (target === ruler.value) resize()
      else if (target instanceof HTMLElement) {
        const id = target.closest<HTMLElement>('[data-profile-item]')?.dataset.profileItem
        if (id !== undefined) heights.set(id, target.offsetHeight)
      }
    }
  }))
const vItem: Directive<HTMLElement> = {
  mounted(item) {
    const watched = watchedIn(item)
    if (watched) observe().observe(watched)
  },
  beforeUnmount(item) {
    const watched = watchedIn(item)
    if (watched) observer?.unobserve(watched)
  },
}
/* Before the first paint: the first thing seen is the board itself. */
onMounted(() => {
  observe().observe(ruler.value!)
  resize()
})
onBeforeUnmount(() => observer?.disconnect())
watch(() => [chat, ...shown.value.map(({ id }) => id)].join(), settle, { flush: 'post' })

/* The order of the keyboard and of a screen reader is that of the eyes: the main column, then the one beside it. */
const order = computed(() => {
  const all = [PERSON, ...(chat ? [CHAT] : []), ...plan.value.map(({ id }) => id).filter((id) => byId.value.has(id))]
  for (const { id } of shown.value) if (!all.includes(id)) all.push(id)
  const layout = found.value?.layout
  if (!layout) return all
  const placed = [...layout.top, ...layout.lower.flat(), ...(layout.side ?? [])].filter((id) => all.includes(id))
  return [...placed, ...all.filter((id) => !placed.includes(id))]
})
const placing = computed(() => found.value && placesOf(found.value.layout, grid.value, heightNow, found.value.floors))
const chatRoom = computed(() => Math.max(0, (placing.value?.places.get(CHAT)?.height ?? 0) - heightNow(CHAT)))
function styleOf(id: string): Record<string, string> | undefined {
  const place = placing.value?.places.get(id)
  if (!place) return undefined
  const { left, top, width: wide, height } = place
  return { left: `${left}px`, top: `${top}px`, width: `${wide}px`, ...(id !== PERSON && { height: `${height}px` }) }
}

const opened = computed(() => sections.find(({ id }) => id === context.section.value))
/* The frame of a section and its rows come from the network with the first one opened. One that does not come is said on its tile and
   gives the address back, so that the next press asks again. */
const { component: Sheet, failure: unopened, open: load } = useWindow(() => import('./sheet.vue'))
const unopenedAt = shallowRef<string>()
watch(
  () => (found.value === undefined ? undefined : opened.value?.id),
  async (id) => {
    if (id === undefined || Sheet.value) return
    await load()
    if (!unopened.value) return
    unopenedAt.value = id
    context.close()
  },
)
const covered = shallowRef<string>()
const boxOf = (id: string): DOMRect | undefined =>
  itemOf(id)?.querySelector('[data-profile-tile]')?.getBoundingClientRect()
/* A section whose last chip is gone has no tile left. */
const returnTo = (id: string): HTMLElement | undefined =>
  itemOf(id)?.querySelector<HTMLElement>('.tile-open') ?? root.value ?? undefined
</script>

<template>
  <div
    ref="root"
    class="relative w-full min-w-0 outline-none"
    tabindex="-1"
    data-nuxt-stack-profile
  >
    <div
      ref="ruler"
      class="h-0 w-full"
      aria-hidden="true"
    />
    <UAlert
      v-if="isVisit"
      color="neutral"
      variant="subtle"
      :icon="EyeIcon"
      title="Вы вошли как этот человек: всё видно, но изменить ничего нельзя"
      class="mx-auto mb-4"
      :style="placing ? { maxWidth: `${placing.width}px` } : undefined"
    />
    <div
      class="relative mx-auto max-w-full"
      :class="!placing && 'flex flex-col gap-3'"
      :style="placing ? { width: `${placing.width}px`, height: `${placing.height}px` } : undefined"
    >
      <!-- Until the places are found, what will move is not seen: a page rendered by the server would jump. The plates stand still. -->
      <div
        v-if="!placing"
        class="absolute inset-x-0 top-0 grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-3"
        aria-hidden="true"
      >
        <div
          v-for="id in order"
          :key="id"
          class="h-40 rounded-2xl bg-elevated/60 motion-safe:animate-pulse"
        />
      </div>
      <div
        v-for="id in order"
        :key="id"
        v-item
        :data-profile-item="id"
        :class="
          placing?.places.has(id)
            ? 'absolute'
            : placing
              ? 'rounded-2xl bg-elevated/60 *:invisible motion-safe:animate-pulse'
              : 'invisible'
        "
        :style="styleOf(id)"
      >
        <PersonHead
          v-if="id === PERSON"
          :person="person"
          :exit="exit"
        />
        <component
          :is="ChatTile"
          v-else-if="id === CHAT"
          :room="chatRoom"
        />
        <Tile
          v-else-if="byId.has(id)"
          :section="byId.get(id)!"
          :weight="weights.get(id) ?? 'ordinary'"
          :is-said="isSaid"
          :accounts="byId.get(id)!.ofAccount ? choices : undefined"
          :account="current"
          :is-covered="covered === id"
          :unopened="unopenedAt === id ? unopened : undefined"
          @update:account="account = $event"
        >
          <template
            v-for="(_, name) in $slots"
            #[name]="slot"
          >
            <slot
              :name="name"
              v-bind="slot"
            />
          </template>
        </Tile>
      </div>
    </div>
    <component
      :is="Sheet"
      v-if="Sheet"
      :section="opened"
      :accounts="accounts"
      :account="current"
      :from="boxOf"
      :back="returnTo"
      @update:account="account = $event"
      @cover="covered = $event"
    >
      <template
        v-for="(_, name) in $slots"
        #[name]="slot"
      >
        <slot
          :name="name"
          v-bind="slot"
        />
      </template>
    </component>
  </div>
</template>

<style>
@keyframes nuxt-stack-lit {
  from {
    background-color: color-mix(in oklab, var(--ui-primary) 20%, transparent);
  }
}
.nuxt-stack-lit {
  animation: nuxt-stack-lit 1.8s ease-out;
}
@media (prefers-reduced-motion: reduce) {
  .nuxt-stack-lit {
    animation: none;
  }
}
</style>
