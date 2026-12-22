<script setup lang="ts">
import { useSession } from '~/utils/auth-client'

/* Так делают приложения с пространствами: страница монтируется заново, когда меняется, чьё это, — и страница входа посреди перехода с
   неё тоже. Тест включает это меткой, а `remount()` монтирует заново в выбранный им миг. */
const session = import.meta.client && localStorage.getItem('keyedPage') ? useSession() : undefined
const remounts = useState('remounts', () => 0)
</script>

<template>
  <NuxtPage :key="session || remounts ? `${remounts}:${session?.data?.user.id ?? ''}` : undefined" />
</template>
