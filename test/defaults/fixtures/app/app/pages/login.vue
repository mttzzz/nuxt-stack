<script setup lang="ts">
import { brand } from '../parts/brand'

definePageMeta({ layout: false })
</script>

<template>
  <div>{{ brand(useRoute().path.length) }}</div>
</template>

<style scoped>
div {
  color: gray;
}
</style>
