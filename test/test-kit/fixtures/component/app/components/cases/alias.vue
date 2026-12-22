<script setup lang="ts">
import { computed as calc } from 'vue'
const doubled = calc(() => 2)
const plain = computed(() => 3)
</script>
<template>
  <p>{{ doubled }}-{{ plain }}</p>
</template>
