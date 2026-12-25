<script setup lang="ts">
/* ПОЛОСКА «НЕ УДАЛОСЬ ЗАГРУЗИТЬ» под шапкой страницы: без неё сбой сервера выглядит как «ничего не найдено». Когда она нужна, решает
   trouble.ts. Свои стили — обычный CSS: Tailwind проекта классов пакета не читает. */

import UAlert from '@nuxt/ui/components/Alert.vue'
import { computed } from 'vue'

import { NoAnswerIcon } from '../icons.ts'
import { useReadNotice } from './use-read-notice.ts'

const { title, isMissing, isRetrying, retry } = useReadNotice()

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
    v-if="title"
    class="read-notice"
    role="alert"
  >
    <UAlert
      color="error"
      variant="subtle"
      orientation="horizontal"
      :icon="NoAnswerIcon"
      :title="title"
      :description="isMissing ? 'Сервер не ответил. Это не значит, что их нет.' : undefined"
      :actions="actions"
    />
  </div>
</template>

<style scoped>
.read-notice {
  flex: none;
  padding: 0.75rem 1rem 0;
}

@media (min-width: 640px) {
  .read-notice {
    padding-inline: 1.5rem;
  }
}
</style>
