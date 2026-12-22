<script setup lang="ts">
import { createLogger } from '@mttzzz/nuxt-stack/logger/client'
import { flush } from '@sentry/vue'

const logger = createLogger('fixture')

function click() {
  throw new TypeError('click boom')
}

onMounted(() => {
  Object.assign(window, {
    flushSentry: () => flush(5000),
    scenarios: {
      detached: () =>
        setTimeout(() => {
          throw new RangeError('detached boom')
        }),
      noise: () => {
        console.error('project noise')
        void fetch('/unreachable')
        void Promise.reject(new TypeError('Failed to fetch dynamically imported module: https://cdn.example.com/x.js'))
      },
      logged: () => logger.error('save failed', { error: 'quota exceeded' }),
      console: () => console.warn('raw warning'),
    },
  })
})
</script>

<template>
  <main>
    <button @click="click">click</button>
    <NuxtLink to="/check/a">check</NuxtLink>
    <NuxtLink to="/other">other</NuxtLink>
    <NuxtPage />
  </main>
</template>
