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
import { arrange, isShown, roomOf, saidBy } from './face.ts'
import {
  CHAT,
  choose,
  type Columns,
  columnsIn,
  gridOf,
  heldOf,
  type Layout,
  type Measured,
  onGrid,
  pack,
  PERSON,
  placesOf,
  type Size,
  widthOf,
} from './pack.ts'
import PersonHead from './person-head.vue'
import Tile from './tile.vue'
import type { ProfileAccount, ProfileChatWords, ProfilePerson, ProfileSection } from './types.ts'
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
  chat?: boolean | ProfileChatWords | undefined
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
  () => chat,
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
/* The columns the width has room for, and those the layout has taken. */
const room = computed(() => columnsIn(width.value, shown.value.length + (chat ? 1 : 0)))
const found = shallowRef<{
  layout: Layout
  held: ReadonlyMap<string, number>
  most: Columns
  room: Columns
  at: number
}>()
const grid = computed(() => gridOf(width.value, found.value?.most ?? room.value))
const heights = shallowReactive(new Map<string, number>())

const itemOf = (id: string): HTMLElement | null | undefined =>
  root.value?.querySelector<HTMLElement>(`[data-profile-item="${CSS.escape(id)}"]`)

/* What is as high as the content of a thing: the head itself, the content of a tile without the lines it has added for its place. The chat
   has none, it is as high as its frame. */
const contentOf = (item: HTMLElement): HTMLElement | null =>
  item.dataset.profileItem === PERSON ? item : item.querySelector<HTMLElement>('[data-profile-content]')
/* That height at a width: a thing is drawn by its own box, so it is measured where it is, without the height its place gives it. */
function heightAt(id: string, at: number): number {
  const item = itemOf(id)
  if (!item) return 0
  const { width: heldWidth, height: heldHeight } = item.style
  item.style.width = `${at}px`
  item.style.height = ''
  const height = (contentOf(item) ?? item).offsetHeight
  item.style.width = heldWidth
  item.style.height = heldHeight
  return height
}
/* The grid of a line is for tiles side by side: a tile with nothing beside it is as high as its content. */
const tileHeight = (height: number, most: Columns): number => (most === 1 ? height : onGrid(height))
const heightNow = (id: string, most = found.value?.most ?? room.value): number => {
  const height = heights.get(id) ?? 0
  return id === PERSON || id === CHAT ? height : tileHeight(height, most)
}
/* The chat may be twice as high: a conversation has room above it in any messenger. */
const moreNow = (id: string): number =>
  id === CHAT ? heightNow(CHAT) : roomOf(plan.value.find((placed) => placed.id === id)?.lines ?? 0)
/* The heights at the widths of a layout, so that the places are right before the observer has spoken, and who takes the room in it. */
function take(layout: Layout, most: Columns, at: number): void {
  const now = gridOf(width.value, most)
  for (const [id, place] of placesOf(layout, now, () => 0).places) heights.set(id, heightAt(id, place.width))
  found.value = { layout, held: heldOf(layout, now, (id) => heightNow(id, most), moreNow), most, room: room.value, at }
}
function layoutIn(most: Columns): Layout {
  const now = gridOf(width.value, most)
  const heightOf = (id: string, size: Size): number => heightAt(id, widthOf(size, now))
  const tileOf = (id: string, size: Size): number => tileHeight(heightOf(id, size), most)
  const tiles: Measured[] = plan.value.map(({ id, isRoomy, isWide, lines }) => {
    const natural = heightOf(id, 'regular')
    const regular = tileHeight(natural, most)
    return {
      id,
      isRoomy,
      isWide,
      more: roomOf(lines),
      loose: regular - natural,
      regular,
      wide: most === 3 ? tileOf(id, 'wide') : 0,
      compact: most === 1 ? tileOf(id, 'compact') : 0,
    }
  })
  const [first, second] = plan.value
  const isMain = byId.value.get(first?.id ?? '')?.isMain === true
  const hero = first?.weight === 'hero' && first.isWide ? tiles[0] : undefined
  return pack({
    person: { regular: heightOf(PERSON, 'regular'), wide: most === 3 ? heightOf(PERSON, 'wide') : 0 },
    chat: chat ? heightOf(CHAT, 'regular') : undefined,
    hero,
    tiles: hero ? tiles.slice(1) : tiles,
    isLed: !hero && first?.weight === 'hero',
    isSecondAsking: isMain && second?.isAsking === true,
    grid: now,
  })
}
function settle(): void {
  if (width.value === 0) return
  plan.value = arrange(person, sections)
  const { layout, most } = choose(room.value, layoutIn)
  take(layout, most, width.value)
}

/* A column this close to the one the layout was chosen for keeps it: the tiles do not change places while a window is pulled. */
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
  const isSame =
    before?.room === room.value &&
    Math.abs(gridOf(next, before.most).unit - gridOf(before.at, before.most).unit) <= SAME
  if (isSame) take(before.layout, before.most, before.at)
  else settle()
}

/* The columns share the new room; one that has changed under the hand of the person stays where it is. */
function changed(id: string, height: number): void {
  const before = heightNow(id)
  heights.set(id, height)
  const now = found.value
  if (!now || heightNow(id) === before) return
  const kept = { held: now.held, id: itemOf(id)?.matches(':hover, :focus-within') ? id : undefined }
  found.value = { ...now, held: heldOf(now.layout, grid.value, (one) => heightNow(one), moreNow, kept) }
}

/* What is watched has the height of its content: watching a height set here would answer to itself, which a browser reports as an error. */
let observer: ResizeObserver | undefined
const observe = (): ResizeObserver =>
  (observer ??= new ResizeObserver((entries) => {
    for (const { target } of entries) {
      if (target === ruler.value) resize()
      else if (target instanceof HTMLElement) {
        const id = target.closest<HTMLElement>('[data-profile-item]')?.dataset.profileItem
        if (id !== undefined) changed(id, target.offsetHeight)
      }
    }
  }))
const vItem: Directive<HTMLElement> = {
  mounted(item) {
    const watched = contentOf(item)
    if (watched) observe().observe(watched)
  },
  beforeUnmount(item) {
    const watched = contentOf(item)
    if (watched) observer?.unobserve(watched)
  },
}
/* Before the first paint: the first thing seen is the board itself. */
onMounted(() => {
  observe().observe(ruler.value!)
  resize()
})
onBeforeUnmount(() => observer?.disconnect())
watch(() => [Boolean(chat), ...shown.value.map(({ id }) => id)].join(), settle, { flush: 'post' })

/* The order of the keyboard and of a screen reader is that of the eyes: the main column, then the one beside it. */
const order = computed(() => {
  const all = [PERSON, ...(chat ? [CHAT] : []), ...plan.value.map(({ id }) => id).filter((id) => byId.value.has(id))]
  for (const { id } of shown.value) if (!all.includes(id)) all.push(id)
  const layout = found.value?.layout
  if (!layout) return all
  const placed = [...layout.top, ...layout.lower.flat(), ...(layout.side ?? [])].filter((id) => all.includes(id))
  return [...placed, ...all.filter((id) => !placed.includes(id))]
})
const placing = computed(
  () => found.value && placesOf(found.value.layout, grid.value, (id) => heightNow(id), found.value.held),
)
/* What a place has above the height of its content. */
const roomAt = (id: string): number =>
  Math.max(0, (placing.value?.places.get(id)?.height ?? 0) - (heights.get(id) ?? 0))
function styleOf(id: string): Record<string, string> | undefined {
  const place = placing.value?.places.get(id)
  if (!place) return undefined
  const { left, top, width: wide, height } = place
  /* A layout narrower than the page stands in its middle. */
  const middle = Math.max(0, Math.round((width.value - placing.value!.width) / 2))
  return {
    left: `${middle + left}px`,
    top: `${top}px`,
    width: `${wide}px`,
    ...(id !== PERSON && { height: `${height}px` }),
  }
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
      class="relative w-full"
      :class="!placing && 'flex flex-col gap-3'"
      :style="placing ? { height: `${placing.height}px` } : undefined"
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
          :room="roomAt(CHAT)"
        />
        <Tile
          v-else-if="byId.has(id)"
          :section="byId.get(id)!"
          :weight="weights.get(id) ?? 'ordinary'"
          :is-said="isSaid"
          :room="roomAt(id)"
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
