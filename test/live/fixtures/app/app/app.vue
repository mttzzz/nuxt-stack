<script setup lang="ts">
import { ref } from 'vue'

const isShown = ref(true)
window.liveLog = []
window.dropLive = () => {
  isShown.value = false
}
</script>

<template>
  <LiveStatus v-if="isShown" />
</template>
