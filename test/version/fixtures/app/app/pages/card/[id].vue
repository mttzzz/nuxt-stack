<script setup lang="ts">
const route = useRoute()
const router = useRouter()
report(`card-setup:${useRuntimeConfig().public.release}:${String(route.params.id)}`)
</script>

<template>
  <div data-testid="card">
    card {{ route.params.id }}
    <button @click="router.push('/card/2')">next card</button>
  </div>
</template>
