<script setup lang="ts">
definePageMeta({ layout: false, access: 'public' })

const { id } = useRoute().params
if (id === 'crash') throw new TypeError('карточка упала')
const { data, error } = await useFetch<{ name: string }>(`/api/cards/${id}`)
if (error.value) throw createError({ statusCode: 404, message: 'Карточки нет' })

useSeoMeta({ title: data.value!.name, description: data.value!.name })
useHead({
  script: [
    { innerHTML: 'document.title = "свой скрипт"', tagPosition: 'bodyClose', 'data-stack-keep': 'title' },
    { innerHTML: 'window.isForeign = true', tagPosition: 'bodyClose' },
  ],
})
</script>

<template>
  <main class="card">
    <img
      src="/logo.svg"
      alt=""
    />
    <h1>{{ data!.name }}</h1>
  </main>
</template>

<style scoped>
.card {
  max-width: 321px;
}
</style>
