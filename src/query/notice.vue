<script setup lang="ts">
/* ПОЛОСКА «НЕ УДАЛОСЬ ЗАГРУЗИТЬ» под шапкой страницы: без неё сбой сервера выглядит как «ничего не найдено». Когда она нужна, решает
   trouble.ts. Свои стили — обычный CSS: Tailwind проекта классов пакета не читает. */

import UAlert from '@nuxt/ui/components/Alert.vue'
import { computed } from 'vue'

import { NoAnswerIcon } from '../icons.ts'
import { useReadNotice } from './use-read-notice.ts'

const { words, isRetrying, retry } = useReadNotice()

const actions = computed(() => [
  {
    label: 'Повторить',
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
/* В слое: `class` проекта на полоске снимает отступы обычной утилитой. */
@layer components {
  .read-notice {
    flex: none;
    padding: 0.75rem 1rem;
  }

  /* Жёлтые буквы на светло-жёлтом не прочесть. */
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
