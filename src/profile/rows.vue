<script setup lang="ts">
/* EVERY ROW OF AN OPENED SECTION, changed where it stands: what the frame of the section shows inside. The row the address names comes
   into sight and is lit for a moment. */

import { useAppConfig } from 'nuxt/app'
import { computed, onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from 'vue'

import { USkeleton } from '#components'

import ProfileButton from './button.vue'
import { useProfileContext } from './context.ts'
import ActionRow from './rows/action.vue'
import ChipsRow from './rows/chips.vue'
import ChoiceRow from './rows/choice.vue'
import LinkRow from './rows/link.vue'
import ListRow from './rows/list.vue'
import OwnRow from './rows/own.vue'
import PasswordRow from './rows/password.vue'
import SwitchRow from './rows/switch.vue'
import TelegramRow from './rows/telegram.vue'
import type { ProfileSection } from './types.ts'
import ValueField from './value-field.vue'

const { section } = defineProps<{ section: ProfileSection }>()
defineSlots<Record<`row-${string}`, (props: { isTile: boolean }) => unknown>>()

const context = useProfileContext()
const { icons } = useAppConfig().ui
/* A memory of nothing is no row at all. */
const rows = computed(() => section.rows.filter((row) => row.kind !== 'chips' || row.items.length > 0))

const root = useTemplateRef<HTMLElement>('root')
/* The named row, once its data is here. */
const named = computed(() => rows.value.find(({ id }) => id === context.row.value)?.id)
const pointed = shallowRef<string>()
/* The frame grows from its tile first; a scroll during that would be lost. */
const GROWN_MS = 300
const POINTED_MS = 2400
let timers: ReturnType<typeof setTimeout>[] = []
function stop(): void {
  for (const timer of timers) clearTimeout(timer)
}
function point(id: string | undefined): void {
  stop()
  pointed.value = id
  if (id === undefined) return
  timers = [
    setTimeout(() => {
      const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
      root.value?.querySelector(`[data-row="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', behavior })
    }, GROWN_MS),
    setTimeout(() => (pointed.value = undefined), POINTED_MS),
  ]
}
onMounted(() => point(named.value))
watch(named, point)
onBeforeUnmount(stop)
</script>

<template>
  <div
    ref="root"
    class="flex min-w-0 flex-col"
  >
    <div
      v-if="section.failure"
      class="flex flex-wrap items-center gap-3 py-3.5"
    >
      <p
        class="min-w-0 flex-1 basis-48 text-sm text-highlighted"
        role="alert"
      >
        {{ section.failure.text }}
      </p>
      <ProfileButton
        size="sm"
        color="neutral"
        variant="outline"
        label="Повторить"
        :icon="icons.reload"
        @click="section.failure.retry()"
      />
    </div>
    <div
      v-if="section.isLoading && rows.length === 0"
      class="flex flex-col gap-3 py-3.5"
      aria-busy="true"
    >
      <span
        class="sr-only"
        role="status"
        >Загрузка</span
      >
      <USkeleton class="h-10 w-full" />
      <USkeleton class="h-10 w-full" />
      <USkeleton class="h-10 w-3/4" />
    </div>
    <div
      v-for="row in rows"
      :key="row.id"
      :data-row="row.id"
      class="border-b border-default py-3.5 transition-[background-color,box-shadow] duration-700 last:border-0 motion-reduce:transition-none"
      :class="
        pointed === row.id && 'bg-primary/8 shadow-[0_0_0_0.5rem_color-mix(in_oklab,var(--ui-primary)_8%,transparent)]'
      "
    >
      <ValueField
        v-if="row.kind === 'text'"
        :row="row"
      />
      <SwitchRow
        v-else-if="row.kind === 'switch'"
        :row="row"
      />
      <ChoiceRow
        v-else-if="row.kind === 'choice'"
        :row="row"
      />
      <LinkRow
        v-else-if="row.kind === 'link'"
        :row="row"
      />
      <ActionRow
        v-else-if="row.kind === 'action'"
        :row="row"
      />
      <ListRow
        v-else-if="row.kind === 'list'"
        :row="row"
      />
      <TelegramRow
        v-else-if="row.kind === 'telegram'"
        :row="row"
        :icon="section.icon"
      />
      <PasswordRow
        v-else-if="row.kind === 'password'"
        :row="row"
      />
      <ChipsRow
        v-else-if="row.kind === 'chips'"
        :row="row"
      />
      <OwnRow
        v-else
        :row="row"
        :title="section.title"
      >
        <slot
          :name="`row-${row.id}`"
          :is-tile="false"
        />
      </OwnRow>
    </div>
  </div>
</template>
