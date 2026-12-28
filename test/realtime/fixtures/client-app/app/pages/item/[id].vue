<script setup lang="ts">
import { useItem } from '@mttzzz/nuxt-stack/realtime/client'
import { useQuery } from '@tanstack/vue-query'

const id = String(useRoute().params.id)
useItem(`claims/${id}`)
useQuery({
  queryKey: ['claim', id],
  queryFn: ({ signal }) => $fetch(`/api/read/claim-${id}`, { signal }),
  meta: { live: [['claims', id]] },
})
</script>

<template>
  <NuxtLink to="/">Назад</NuxtLink>
</template>
