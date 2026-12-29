<script setup lang="ts">
/* THE «НЕ УДАЛОСЬ ЗАГРУЗИТЬ» BANNER under the page header: without it a server failure looks like «ничего не найдено». trouble.ts
   decides when it is needed. */

import UAlert from '@nuxt/ui/components/Alert.vue'
import { computed } from 'vue'

import { NoAnswerIcon } from '../icons.ts'
import { say } from '../words/query/index.ts'
import { useReadNotice } from './use-read-notice.ts'

const { words, isRetrying, retry } = useReadNotice()

const actions = computed(() => [
  {
    label: say.again,
    color: 'neutral' as const,
    variant: 'outline' as const,
    loading: isRetrying.value,
    onClick: () => void retry(),
  },
])
</script>

<template>
  <div
    v-if="words"
    class="read-notice"
    :class="words.color"
    role="alert"
  >
    <UAlert
      :color="words.color"
      variant="subtle"
      orientation="horizontal"
      :icon="NoAnswerIcon"
      :title="words.title"
      :description="words.detail"
      :actions="actions"
    />
  </div>
</template>

<style scoped>
/* In a layer: the project's `class` on the banner removes the padding with an ordinary utility. */
@layer components {
  .read-notice {
    flex: none;
    padding: 0.75rem 1rem;
  }

  /* Yellow letters on light yellow are unreadable. */
  .warning :deep(:is([data-slot='title'], [data-slot='description'])) {
    color: var(--ui-text-highlighted);
  }

  @media (min-width: 640px) {
    .read-notice {
      padding-inline: 1.5rem;
    }
  }
}
</style>
