<template>
  <h1>Рабочий стол</h1>
</template>

<script setup lang="ts">
/* Not the gate of the page: the same refusal from another origin, for a person with the cookie `turned` (`live.test.ts`). */
definePageMeta({
  middleware: () => {
    if (!document.cookie.includes('turned')) return
    throw createError({ statusCode: 403, message: 'Нет доступа', data: { code: 'FORBIDDEN' }, fatal: true })
  },
})
</script>
