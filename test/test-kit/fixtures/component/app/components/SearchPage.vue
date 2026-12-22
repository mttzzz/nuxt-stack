<script setup lang="ts">
definePageMeta({ layout: false })
const route = useRoute()
const { price } = usePrice(5)
</script>
<template>
  <p>{{ route.query.q }} {{ price }}</p>
</template>
