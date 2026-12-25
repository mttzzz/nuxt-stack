<script setup lang="ts">
import { scenarios } from './scenarios.ts'

function click() {
  throw new TypeError('click boom')
}

onMounted(() => {
  performance.mark('mounted')
  const nuxtApp = useNuxtApp()
  Object.assign(window, { play: (name: string) => void nuxtApp.runWithContext(() => scenarios[name]!()) })
})
</script>

<template>
  <main>
    <button @click="click">click</button>
    <NuxtLink to="/check/a">check</NuxtLink>
    <NuxtLink to="/other">other</NuxtLink>
    <NuxtLink to="/styled">styled</NuxtLink>
    <NuxtPage />
  </main>
</template>
