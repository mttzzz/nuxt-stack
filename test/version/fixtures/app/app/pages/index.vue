<script setup lang="ts">
/* Переходы программные: NuxtLink подгружает чанк заранее, а сценариям нужен маршрут, чей чанк ещё не грузили. */
const route = useRoute()
const router = useRouter()
const search = computed({
  get: () => String(route.query.q ?? ''),
  set: (q) => void router.replace({ query: { q } }),
})

const renders = ref(0)
watch(renders, () => {
  throw new Error('ошибка отрисовки')
})
function failInHandler(): void {
  throw new Error('ошибка обработчика')
}
async function ask(path: string): Promise<void> {
  await $fetch(path).catch(() => {})
  report('answered')
}
</script>

<template>
  <div data-testid="home">
    <input
      v-model="search"
      data-testid="search"
    />
    <button @click="router.push({ query: { ...route.query, panel: '7' }, hash: '#list' })">panel</button>
    <button
      v-for="path in ['/about', '/dirty', '/section/details', '/card/1']"
      :key="path"
      @click="router.push(path)"
    >
      {{ path }}
    </button>
    <button @click="renders++">render error</button>
    <button @click="failInHandler">handler error</button>
    <button @click="ask('/api/about')">api</button>
    <button @click="ask('/api/removed')">removed api</button>
  </div>
</template>
