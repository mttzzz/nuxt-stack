<script setup lang="ts">
/* WHO IS SIGNED IN, at the bottom of a sidebar: the picture stands on the line of the icons above it, the name and the e-mail beside it. It leads to the person's own page, where «Выйти» is: so there is no menu, and the name is said once. On an «enter as» visit the same place says
   whose eyes these are, and leads back. */

import { useToast } from '@nuxt/ui/composables/useToast'
import { computed, shallowRef, useSlots, useTemplateRef } from 'vue'
import type { RouteLocationRaw } from 'vue-router'

import { UButton, UTooltip } from '#components'

import { isVisiting, readSessionAgain, signedInUser } from '../access/client/store.ts'
import PersonAvatar from '../avatars/person.vue'
import { createFailureText, describeFailure, type Failure } from '../errors/index.ts'
import { retryRead } from '../query/retry.ts'
import { say } from '../words/sidebar/index.ts'
import { BackIcon, ExitIcon } from './person-icons.ts'

type Leave = () => Promise<{ failure?: Failure | undefined } | void>

const { collapsed, bar, to, back, exit, ...own } = defineProps<{
  collapsed?: boolean
  bar?: boolean
  to?: RouteLocationRaw
  back?: Leave
  exit?: Leave
  name?: string
  image?: string | null
}>()

const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const user = computed(signedInUser)
const name = computed(() => textOf(own.name) || textOf(user.value?.name) || textOf(user.value?.email))
/** Under the name; a person without a name has it in its place. */
const email = computed(() => {
  const address = textOf(user.value?.email)
  return address.toLowerCase() === name.value.toLowerCase() ? '' : address
})
const image = computed(() => (own.image === undefined ? textOf(user.value?.image) || null : own.image))
const isVisit = computed(isVisiting)

const slots = useSlots()
const isIcon = computed(() => collapsed || bar)
const hasEnd = computed(() => slots.end !== undefined && !isIcon.value)
/* The ground under the mouse and on the page itself is then that of the row, not of the link. The link ends where `#end` begins: two plates of
   different height would stand side by side. On a visit it would lie over the ring of the block, grey on amber. */
const isPlate = computed(() => to !== undefined && !isIcon.value && (hasEnd.value || isVisit.value))
const side = computed(() => (bar ? 'bottom' : 'right'))
const said = computed(() => (isVisit.value ? `${say.visitAs} ${name.value}` : say.profileOf(name.value)))
/* Without a page there is nothing to press: the picture says the name itself. */
const alone = computed(() => (isVisit.value || to !== undefined ? said.value : name.value))

/* On a visit the way back stands here, and nobody signs somebody else out. */
const way = computed(() => {
  if (isVisit.value) return back && { leave: back, words: say.back, failed: say.backFailed, icon: BackIcon }
  return to === undefined && exit ? { leave: exit, words: say.exit, failed: say.exitFailed, icon: ExitIcon } : undefined
})
const failureText = createFailureText()
const toast = useToast()
async function leave(): Promise<void> {
  if (!way.value) return
  const { leave: run, failed: title } = way.value
  try {
    /* A press in the seconds of a dropped connection never reaches the server, and asking twice does no harm. */
    await retryRead(async () => {
      const failure = (await run())?.failure
      if (failure) throw Object.assign(new Error(title), failure)
    })
  } catch (error) {
    /* The session has ended by itself: nobody can be returned to it or signed out of it, and `watchSession` of the project leads away. */
    if (describeFailure(error).kind === 'unauthorized' && (await readSessionAgain()) === 'ended') return
    const description = failureText(error, { fallback: say.tryAgain, isWrite: false })
    if (description !== undefined) toast.add({ title, description, color: 'error' })
  }
}

/* A long name or address is cut: then a tooltip has both whole, beyond the end of the line: what stands beside the link must not lie under it. */
const root = useTemplateRef<HTMLElement>('root')
const isCut = shallowRef(false)
function measure({ currentTarget }: Event): void {
  if (!(currentTarget instanceof Element)) return
  isCut.value = [...currentTarget.querySelectorAll('[data-person-words] > *')].some(
    (words) => words.scrollWidth > words.clientWidth,
  )
}
const tip = computed(() => [isIcon.value ? alone.value : name.value, email.value].filter(Boolean).join('\n'))
</script>

<template>
  <div
    v-if="name"
    ref="root"
    class="flex min-w-0"
    :class="[
      bar ? 'flex-none items-center' : 'w-full',
      !bar && (isIcon ? 'flex-col items-center' : isVisit ? 'flex-col' : 'items-center gap-1'),
      isVisit && 'rounded-lg bg-warning/10 ring ring-warning/40 ring-inset',
      isVisit && collapsed && 'py-0.5',
    ]"
    :role="isVisit ? 'group' : undefined"
    :aria-label="isVisit ? said : undefined"
    :data-nuxt-stack-person="isVisit ? 'visit' : 'own'"
  >
    <p
      v-if="isVisit && !isIcon"
      class="px-2.5 pt-1.5 text-xs text-toned"
      aria-hidden="true"
    >
      {{ say.visitAs }}
    </p>
    <div
      class="flex min-w-0 items-center"
      :class="[
        !isIcon && 'flex-1',
        isPlate && 'rounded-md transition-colors',
        isPlate &&
          (isVisit
            ? 'mx-0.5 has-[[data-person]:active]:bg-warning/15 has-[[data-person][aria-current=page]]:bg-warning/15 [@media(hover:hover)]:has-[[data-person]:hover]:bg-warning/15'
            : 'has-[[data-person]:active]:bg-elevated has-[[data-person][aria-current=page]]:bg-elevated [@media(hover:hover)]:has-[[data-person]:hover]:bg-elevated'),
      ]"
      data-person-row
    >
      <UTooltip
        :text="tip"
        :reference="isIcon ? undefined : (root ?? undefined)"
        :disabled="!(isIcon || isCut)"
        :content="{ side }"
      >
        <!-- 32 px in a column of 20 px icons: six pixels less before it, so that all of them have one middle. -->
        <UButton
          :to="to"
          :as="to === undefined ? 'div' : undefined"
          color="neutral"
          :variant="to === undefined ? 'link' : 'ghost'"
          size="md"
          exact
          :active-class="isPlate ? 'text-highlighted' : 'bg-elevated text-highlighted'"
          class="min-w-0 pointer-coarse:min-h-(--press)"
          :class="[
            isIcon && 'justify-center pointer-coarse:min-w-(--press)',
            isIcon
              ? bar
                ? 'rounded-full p-1.5'
                : isVisit
                  ? 'p-px'
                  : 'p-1'
              : 'flex-1 justify-start gap-2 py-1 ps-1 pe-2.5',
            to === undefined && 'cursor-default text-default hover:text-default',
            isPlate && 'hover:bg-transparent active:bg-transparent',
            isPlate && isVisit && 'ps-0.5',
            isIcon && isVisit && 'hover:bg-warning/15 active:bg-warning/15',
          ]"
          :aria-label="isIcon && to !== undefined ? said : undefined"
          data-person
          @pointerenter="measure"
          @focus="measure"
        >
          <PersonAvatar
            :name="name"
            :image="image"
            :size="isIcon ? 'sm' : 'md'"
            :alt="isIcon && to === undefined ? alone : undefined"
            class="shrink-0"
          />
          <span
            v-if="!isIcon"
            class="flex min-w-0 flex-col text-start"
            data-person-words
          >
            <span class="truncate">{{ name }}</span>
            <span
              v-if="email"
              class="truncate text-xs font-normal text-muted"
              >{{ email }}</span
            >
          </span>
        </UButton>
      </UTooltip>
      <!-- Beside the link, not in it: what stands here may be a press of its own. The words give way, not this. -->
      <div
        v-if="hasEnd"
        class="me-1 flex flex-none items-center"
        data-person-end
      >
        <slot name="end" />
      </div>
    </div>
    <UTooltip
      v-if="way"
      :text="way.words"
      :disabled="!isIcon && isVisit"
      :content="{ side }"
    >
      <UButton
        :icon="way.icon"
        :label="isIcon || !isVisit ? undefined : way.words"
        :aria-label="way.words"
        color="neutral"
        :variant="isIcon || !isVisit ? 'ghost' : 'outline'"
        size="sm"
        :square="isIcon || !isVisit"
        class="shrink-0 justify-center pointer-coarse:min-h-(--press) pointer-coarse:min-w-(--press)"
        :class="[isVisit && !isIcon && 'mx-1.5 mt-0.5 mb-1.5', bar && 'min-h-10 min-w-10']"
        loading-auto
        data-person-leave
        @click="leave"
      />
    </UTooltip>
  </div>
</template>
