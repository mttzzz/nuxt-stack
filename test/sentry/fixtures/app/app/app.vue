<script setup lang="ts">
import { getCurrentInstance } from 'vue'

import { scenarios } from './scenarios.ts'

function click() {
  throw new TypeError('click boom')
}

const component = getCurrentInstance()?.proxy
onMounted(() => {
  const nuxtApp = useNuxtApp()
  Object.assign(window, { component, play: (name: string) => void nuxtApp.runWithContext(() => scenarios[name]!()) })
})
</script>

<template>
  <main>
    <button @click="click">click</button>
    <input
      name="note"
      type="text"
    />
    <NuxtLink to="/check/a">check</NuxtLink>
    <NuxtLink to="/other">other</NuxtLink>
    <NuxtLink to="/styled">styled</NuxtLink>
    <NuxtPage />
  </main>
</template>
