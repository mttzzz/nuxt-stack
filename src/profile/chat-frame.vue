<script setup lang="ts">
/* THE SHAPE OF THE CHAT TILE, the same before its code and its words have come: the room for the last lines has one height, so nothing
   moves when they do. In a higher place that room takes the rest. */

import { USkeleton } from '#components'
import { title } from '#nuxt-stack/voice/chat'

import { ChatIcon, ChevronIcon } from './board-icons.ts'
import { useProfileContext } from './context.ts'

defineSlots<{ open?: () => unknown; badge?: () => unknown; default?: () => unknown; field?: () => unknown }>()
const { isVisit } = useProfileContext()
</script>

<template>
  <article
    class="group/tile @container relative flex h-full min-w-0 flex-col overflow-clip rounded-2xl bg-default shadow-xs ring ring-default transition-[translate,box-shadow] duration-150 hover:shadow-md hover:ring-accented has-[.tile-open:active]:translate-y-0 has-[.tile-open:active]:shadow-xs has-[.tile-open:focus-visible]:outline-2 has-[.tile-open:focus-visible]:outline-offset-2 has-[.tile-open:focus-visible]:outline-primary motion-safe:hover:-translate-y-0.5 motion-reduce:transition-none dark:bg-elevated/50 dark:shadow-none"
    data-profile-chat
  >
    <slot name="open" />
    <header class="pointer-events-none relative flex items-center gap-2 px-5 pt-4">
      <ChatIcon class="size-4 shrink-0 text-muted" />
      <h3 class="min-w-0 flex-1 truncate text-sm font-medium text-toned">{{ title }}</h3>
      <slot name="badge" />
      <ChevronIcon
        class="-me-1 size-4 shrink-0 text-dimmed transition-[translate,color] duration-150 group-hover/tile:translate-x-0.5 group-hover/tile:text-toned motion-reduce:transition-none"
      />
    </header>
    <div class="pointer-events-none relative flex min-w-0 grow flex-col gap-3 px-5 pt-3.5 pb-5">
      <div class="-mx-5 flex h-38 grow flex-col justify-end gap-1.5 overflow-hidden px-5 max-sm:h-28">
        <slot>
          <div
            class="flex flex-col gap-1.5"
            role="status"
          >
            <USkeleton class="h-8 w-3/5 self-end rounded-2xl" />
            <USkeleton class="h-8 w-4/5 rounded-2xl" />
            <USkeleton class="h-4 w-24 max-w-full" />
            <span class="sr-only">Переписка загружается</span>
          </div>
        </slot>
      </div>
      <div
        v-if="!isVisit"
        class="h-10"
      >
        <slot name="field">
          <div class="h-10 rounded-full bg-elevated/60" />
        </slot>
      </div>
    </div>
  </article>
</template>
