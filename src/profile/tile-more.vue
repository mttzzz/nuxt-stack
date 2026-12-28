<script setup lang="ts">
/* A TILE HIGHER THAN ITS CONTENT SAYS MORE instead of standing empty: what its section still holds, a line each, only whole ones. */

import type { MoreLine } from './face.ts'

defineProps<{ lines: readonly MoreLine[] }>()
</script>

<template>
  <dl
    data-profile-more
    class="pointer-events-none relative mx-5 -mt-1 border-t border-default pt-1 @max-[283px]:mx-3.5"
  >
    <!-- Half of a phone's screen: the value goes on after the name and is cut first. -->
    <div
      v-for="line in lines"
      :key="line.id"
      class="flex h-6 min-w-0 items-center justify-between gap-4 text-xs @max-[283px]:block @max-[283px]:truncate @max-[283px]:leading-6"
    >
      <dt class="min-w-0 grow basis-0 truncate text-muted @max-[283px]:inline @max-[283px]:text-toned">
        {{ line.label }}
      </dt>
      <dd
        class="max-w-3/5 min-w-0 truncate text-end font-medium text-toned @max-[283px]:ms-1.5 @max-[283px]:inline @max-[283px]:font-normal @max-[283px]:text-muted"
      >
        {{ line.value }}
      </dd>
    </div>
  </dl>
</template>
