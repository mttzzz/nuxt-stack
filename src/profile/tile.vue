<script setup lang="ts">
/* A TILE answers one question about its subject and offers a press or two; everything else is inside. The whole tile is the button that
   opens it: the button lies under the content, and the tile's own controls stand above it. Its width decides how it is drawn: half of a
   phone's screen, one column or two, by the size of the tile itself. */

import { computed, shallowRef, useTemplateRef, watch } from 'vue'

import { UBadge, UIcon, USkeleton } from '#components'

import AccountSwitch from './account-switch.vue'
import { ChevronIcon, CheckIcon } from './board-icons.ts'
import ProfileButton from './button.vue'
import Connection from './connection.vue'
import { useProfileContext } from './context.ts'
import { faceOf, isBlank, linesIn, moreOf, type Weight, wordsOf } from './face.ts'
import TileAttention from './tile-attention.vue'
import TileFigure from './tile-figure.vue'
import TileMore from './tile-more.vue'
import TileQuick from './tile-quick.vue'
import TileThings from './tile-things.vue'
import type { ProfileAccount, ProfileSection } from './types.ts'
import { useRetry } from './use-retry.ts'
import { useWindow } from './use-window.ts'

const {
  section,
  weight,
  isSaid,
  room = 0,
  accounts = undefined,
  isCovered = false,
  unopened = undefined,
} = defineProps<{
  section: ProfileSection
  weight: Weight
  /** The head says these words already. */
  isSaid: (words: string) => boolean
  /** How much higher its place is than its content, px. */
  room?: number | undefined
  /** Those to choose from, when the section belongs to the chosen account. */
  accounts?: readonly ProfileAccount[] | undefined
  /** The opened sheet stands on the tile. */
  isCovered?: boolean | undefined
  /** Why the sheet asked for from here did not open. */
  unopened?: string | undefined
}>()
const account = defineModel<string>('account')
defineSlots<Record<`row-${string}`, (props: { isTile: boolean }) => unknown>>()
const { section: opened, saved, open } = useProfileContext()

const face = computed(() => faceOf(section, isSaid))
const more = computed(() =>
  section.isLoading || section.failure ? [] : moreOf(section, face.value, isSaid).slice(0, linesIn(room)),
)
const isOpen = computed(() => opened.value === section.id)
/* A connection that asks to be mended is drawn with its request, not apart from it. */
const isAsking = computed(() => face.value.main !== undefined && face.value.attention?.row === face.value.main)
const hasPicture = computed(() =>
  Boolean(
    section.summary ||
    (face.value.main && !isAsking.value) ||
    face.value.chips.length > 0 ||
    face.value.statements.length > 0,
  ),
)
const hasAside = computed(() => Boolean(face.value.attention) || face.value.quick.length > 0)
/* A wide tile sets what it draws beside what it asks. */
const isSplit = computed(() => hasPicture.value && hasAside.value)

/* Data asked for anew keep the height the tile had. */
const body = useTemplateRef<HTMLElement>('body')
const floor = shallowRef<number>()
watch(
  () => section.isLoading,
  (isLoading) => {
    floor.value = isLoading ? body.value?.offsetHeight : undefined
  },
  { flush: 'pre' },
)

/* What was pressed on the tile may be gone with the answer: the focus goes to the tile then, not to the top of the page. */
const opener = useTemplateRef<HTMLButtonElement>('opener')
const { failure, isRetrying, retry } = useRetry({
  failure: () => section.failure,
  isWaiting: () => isBlank(section),
  isOpen: () => isOpen.value,
  focus: { from: useTemplateRef<HTMLElement>('lost'), to: opener },
})
watch(
  saved,
  (id) => {
    const row = section.rows.find((one) => one.id === id)
    const active = document.activeElement
    if (!row || !active || !opener.value) return
    /* Safari does not focus a pressed button: the focus is then on what holds the tile. A switch stays where it was pressed. */
    if (active === document.body || (row.kind !== 'switch' && active.contains(opener.value)))
      opener.value.focus({ preventScroll: true })
  },
  { flush: 'post' },
)

const connecting = shallowRef<string>()
const telegram = computed(() => section.rows.find((row) => row.kind === 'telegram' && row.id === connecting.value))
/* The window with the code comes from the network when it is wanted. */
const {
  component: TelegramWindow,
  isOpen: isConnecting,
  failure: noWindow,
  open: openWindow,
} = useWindow(() => import('./telegram-window.vue'))
function connect(row: string): void {
  connecting.value = row
  void openWindow()
}
</script>

<template>
  <article
    class="group/tile @container relative flex h-full min-w-0 flex-col overflow-clip rounded-2xl ring transition-[translate,box-shadow,background-color] duration-150 hover:shadow-md has-[.tile-open:active]:translate-y-0 has-[.tile-open:active]:shadow-xs has-[.tile-open:focus-visible]:outline-2 has-[.tile-open:focus-visible]:outline-offset-2 has-[.tile-open:focus-visible]:outline-primary motion-safe:hover:-translate-y-0.5 motion-reduce:transition-none"
    :class="[
      weight === 'quiet'
        ? 'ring-default hover:bg-default dark:hover:bg-elevated/50'
        : 'bg-default ring-default hover:ring-accented dark:bg-elevated/50 dark:shadow-none',
      weight === 'hero' ? 'shadow-sm' : weight === 'ordinary' ? 'shadow-xs' : '',
      isCovered ? 'invisible' : '',
    ]"
    :data-profile-tile="section.id"
  >
    <!-- The button stands on the heading and is pressed on the whole tile: what stands on the tile lies above it, never on its middle. -->
    <button
      ref="opener"
      type="button"
      class="tile-open absolute inset-x-0 top-0 h-12 cursor-pointer outline-none after:absolute after:inset-x-0 after:top-0 after:h-[999px]"
      :aria-label="`${section.title}: открыть`"
      :aria-expanded="isOpen"
      @click="open(section.id)"
    />

    <!-- As high as what it says, whatever the height of the tile: the board places the tiles by it. -->
    <div
      class="flex min-w-0 flex-col"
      data-profile-content
    >
      <!-- Half a phone's screen: the sign and the arrow on one line, the title under them at its full width. -->
      <header
        class="pointer-events-none relative flex items-center gap-2 px-5 pt-4 @max-[283px]:flex-wrap @max-[283px]:px-3.5 @max-[283px]:pt-3.5"
      >
        <UIcon
          :name="section.icon"
          class="size-4 shrink-0 text-muted"
        />
        <h3
          class="line-clamp-2 min-w-0 flex-1 text-sm font-medium wrap-anywhere text-toned @max-[283px]:order-last @max-[283px]:basis-full"
        >
          {{ section.title }}
        </h3>
        <AccountSwitch
          v-if="accounts && account"
          v-model="account"
          :accounts="accounts"
          class="pointer-events-auto -my-1 hidden max-w-[45%] shrink-0 @min-[640px]:inline-flex"
        />
        <span
          v-if="face.amount"
          class="shrink-0 text-xs text-muted tabular-nums @max-[283px]:hidden"
          >{{ face.amount }}</span
        >
        <UBadge
          v-if="face.news"
          size="sm"
          class="shrink-0 rounded-full tabular-nums"
        >
          {{ face.news }}<span class="sr-only"> новых</span>
        </UBadge>
        <ChevronIcon
          class="-me-1 ms-auto size-4 shrink-0 text-dimmed transition-[translate,color] duration-150 group-hover/tile:translate-x-0.5 group-hover/tile:text-toned motion-reduce:transition-none"
        />
      </header>

      <div
        ref="body"
        class="pointer-events-none relative flex min-w-0 flex-col gap-4 px-5 pt-3 pb-5 @max-[283px]:px-3.5 @max-[283px]:pt-2.5 @max-[283px]:pb-3.5"
        :class="
          isSplit &&
          !isBlank(section) &&
          !failure &&
          '@min-[640px]:grid @min-[640px]:grid-cols-2 @min-[640px]:items-center @min-[640px]:gap-10'
        "
        :style="floor ? { minHeight: `${floor}px` } : undefined"
      >
        <div
          v-if="isBlank(section) && !failure"
          class="flex flex-col gap-3"
          role="status"
        >
          <USkeleton class="h-8 w-32 max-w-full" />
          <USkeleton class="h-4 w-48 max-w-full" />
          <USkeleton class="h-4 w-40 max-w-full" />
          <span class="sr-only">{{ section.title }}: загружается</span>
        </div>
        <div
          v-else-if="failure"
          ref="lost"
          class="flex flex-col items-start gap-3"
        >
          <p class="text-sm text-pretty wrap-anywhere text-toned">{{ failure.text }}</p>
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
        <template v-else>
          <div
            v-if="accounts && account"
            class="@min-[640px]:hidden"
          >
            <AccountSwitch
              v-model="account"
              :accounts="accounts"
              class="pointer-events-auto self-start"
            />
          </div>
          <p
            v-if="face.amount"
            class="-mb-2 hidden text-xs text-muted tabular-nums @max-[283px]:block"
          >
            {{ face.amount }}
          </p>

          <div
            v-if="hasPicture"
            class="flex min-w-0 flex-col gap-4"
          >
            <TileFigure
              v-if="section.summary"
              :summary="section.summary"
              :is-hero="weight === 'hero'"
              :is-halved="isSplit"
            />
            <Connection
              v-if="face.main?.kind === 'telegram' && !isAsking"
              :row="face.main"
              :icon="section.icon"
            />
            <TileThings
              v-else-if="face.main?.kind === 'list'"
              :row="face.main"
            />
            <div
              v-else-if="face.main?.kind === 'own'"
              inert
            >
              <slot
                :name="`row-${face.main.id}`"
                :is-tile="true"
              />
            </div>
            <div
              v-else-if="face.main?.kind === 'password'"
              class="min-w-0"
            >
              <p
                class="text-base/6 font-semibold tracking-[0.3em] text-highlighted"
                aria-hidden="true"
              >
                ••••••••
              </p>
              <p class="mt-0.5 text-sm text-pretty wrap-anywhere text-muted">
                {{ face.main.value ?? face.main.label }}
              </p>
            </div>

            <div
              v-for="row in face.chips"
              :key="row.id"
              class="min-w-0"
            >
              <p class="text-xs text-muted">{{ row.label }}</p>
              <p class="mt-1.5 flex flex-wrap gap-1.5">
                <UBadge
                  v-for="item in row.items.slice(0, 3)"
                  :key="item.id"
                  color="neutral"
                  variant="subtle"
                  :label="item.label"
                  class="max-w-full"
                  :ui="{ label: 'truncate' }"
                />
                <UBadge
                  v-if="row.items.length > 3"
                  color="neutral"
                  variant="outline"
                  :label="`+${row.items.length - 3}`"
                />
              </p>
            </div>

            <div
              v-for="row in face.statements"
              :key="row.id"
              class="min-w-0"
            >
              <p class="text-xs text-muted">{{ row.label }}</p>
              <p
                class="-mx-1 mt-0.5 line-clamp-2 w-fit max-w-[calc(100%+0.5rem)] rounded-md px-1 text-sm font-medium text-pretty wrap-anywhere text-highlighted"
                :class="saved === row.id && 'nuxt-stack-lit'"
              >
                {{ wordsOf(row)
                }}<CheckIcon
                  v-if="saved === row.id"
                  class="ms-1.5 inline-block size-4 align-[-0.15em] text-success"
                />
              </p>
            </div>
          </div>

          <p
            v-if="face.note"
            class="text-sm text-pretty wrap-anywhere text-toned"
          >
            {{ face.note }}
          </p>

          <div
            v-if="hasAside"
            class="flex min-w-0 flex-col gap-3"
            :class="face.attention && ['order-first', isSplit && '@min-[640px]:order-none']"
          >
            <Connection
              v-if="face.main?.kind === 'telegram' && isAsking"
              :row="face.main"
              :icon="section.icon"
              is-wordless
            />
            <!-- What is half done for one account must not be finished for another: they have rows of the same ids. -->
            <TileAttention
              v-if="face.attention"
              :key="`${account}:${face.attention.row.id}`"
              :attention="face.attention"
              :section="section.id"
              @connect="connect(face.attention.row.id)"
            />
            <!-- What is pressed stands under a hairline, apart from what is read. -->
            <div
              v-if="face.quick.length > 0"
              class="flex min-w-0 flex-col gap-3"
              :class="
                hasPicture && ['border-t border-default pt-3', isSplit && '@min-[640px]:border-t-0 @min-[640px]:pt-0']
              "
            >
              <TileQuick
                v-for="row in face.quick"
                :key="`${account}:${row.id}`"
                :row="row"
                :section="section.id"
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
              </TileQuick>
            </div>
          </div>
        </template>
      </div>

      <p
        v-if="unopened ?? noWindow"
        role="alert"
        class="relative px-5 pb-4 text-sm text-pretty text-error @max-[283px]:px-3.5"
      >
        {{ unopened ?? noWindow }}
      </p>
    </div>

    <TileMore
      v-if="more.length > 0"
      :lines="more"
    />

    <component
      :is="TelegramWindow"
      v-if="TelegramWindow && telegram?.kind === 'telegram'"
      :key="`${account}:${telegram.id}`"
      v-model:open="isConnecting"
      :row="telegram"
    />
  </article>
</template>
