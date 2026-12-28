<script setup lang="ts">
import { useItem } from '@mttzzz/nuxt-stack/realtime/client'

const id = String(useRoute().params.id)
useItem(`claims/${id}`)
const { data } = useLive(`claims/${id}`, [['claims', id], 'comments'])
</script>

<template>
  <h1>Страница</h1>
  <pre>{{ data }}</pre>
</template>
