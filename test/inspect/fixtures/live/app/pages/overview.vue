<script setup lang="ts">
const { data } = useLive('overview', ['claims'])
/* The page writes its default into its address, and is the same page. */
const router = useRouter()
onMounted(() => void router.replace({ query: { period: 'all' } }))
</script>

<template>
  <h1>Страница</h1>
  <pre>{{ data }}</pre>
</template>
