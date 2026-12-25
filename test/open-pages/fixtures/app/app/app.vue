<script setup lang="ts">
/* The order is intentional: a search ban placed after a function template does not get into
   the empty shell, but must get into a drawn page. */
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
