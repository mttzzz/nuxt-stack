<script setup lang="ts">
/* Порядок намеренный: запрет поиска после шаблона-функции в пустую оболочку не попадает, а в нарисованную страницу обязан. */
useHead({ titleTemplate: (title) => (title ? `${title} · my-app` : 'my-app') })
useSeoMeta({ robots: 'noindex' })

const isWaiting = import.meta.server && useRuntimeConfig().trouble === 'blank'
</script>

<template>
  <UApp>
    <p v-if="isWaiting">Проверяем вход</p>
    <NuxtLayout v-else>
      <NuxtPage />
    </NuxtLayout>
  </UApp>
</template>
