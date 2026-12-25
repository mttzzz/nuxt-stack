<script setup lang="ts">
import { useLiveSocket } from '@mttzzz/nuxt-stack/live/client'
import { onMounted, ref } from 'vue'

const user = ref<string>()
async function readSession() {
  try {
    user.value = (await $fetch<{ user: string | null }>('/api/session')).user ?? undefined
    window.liveLog.push(`session ${user.value}`)
  } catch {
    /* The server is down: the session stays as it was. */
  }
}

const { isConnected } = useLiveSocket({
  enabled: () => user.value !== undefined,
  query: () => ({ user: user.value ?? '' }),
  onMessage(data) {
    if (data === 'hello') window.helloAt = Date.now()
    window.liveLog.push(data)
    if (data === 'boom') throw new Error('boom')
  },
  onReconnect: () => window.liveLog.push('reconnect'),
  onRefused: () => {
    window.liveLog.push('refused')
    void readSession()
  },
})
window.liveUser = (value) => {
  user.value = value
}
onMounted(readSession)
</script>

<template>
  <p>{{ isConnected ? 'online' : 'offline' }}</p>
</template>
