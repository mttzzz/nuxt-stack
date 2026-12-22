<script lang="ts">
import { computed } from 'vue'
export const three = computed(() => 3)
</script>
<script setup lang="ts">
const four = computed(() => 4)
</script>
<template>
  <p>{{ three }}{{ four }}</p>
</template>
