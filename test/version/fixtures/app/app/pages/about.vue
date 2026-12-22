<script setup lang="ts">
const release = useRuntimeConfig().public.release
const router = useRouter()
report(`about-setup:${release}`)
const { data } = await useAsyncData('about', () => $fetch('/api/about'))
</script>

<template>
  <div data-testid="about">
    about {{ release }} {{ data?.ok }}
    <button @click="router.push('/')">home</button>
  </div>
</template>
