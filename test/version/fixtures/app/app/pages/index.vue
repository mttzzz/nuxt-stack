<script setup lang="ts">
/* Navigation is programmatic: NuxtLink preloads the chunk, but the scenarios need a route whose chunk has not been loaded yet. */
const route = useRoute()
const router = useRouter()
const search = computed({
  get: () => String(route.query.q ?? ''),
  set: (q) => void router.replace({ query: { q } }),
})

/* What the test named is what breaks: each kind of failure reaches `vue:error` with its own Vue code. */
const broken = ref<'render' | 'setup' | 'loader' | 'update' | 'watch' | 'bounded'>()
const failure = shallowRef<unknown>()
const SetupFails = defineComponent({
  setup() {
    throw new TypeError('setup')
  },
})
const RenderFails = defineComponent(() => () => {
  throw new TypeError('bounded')
})
const LoaderFails = defineAsyncComponent(() => Promise.reject(new TypeError('loader')))
/* The attribute is set by the DOM patch after rendering: this is a component update, not `render`. */
const unprintable = {
  toString(): string {
    throw new TypeError('update')
  },
}
function content(): string {
  if (broken.value === 'render') throw new TypeError('render')
  if (failure.value) throw failure.value
  return ''
}
watch(broken, (kind) => {
  if (kind === 'watch') throw new TypeError('watch')
})
function failInHandler(): void {
  throw new Error('ошибка обработчика')
}
function showFailedRequest(): void {
  $fetch('/api/removed').catch((error: unknown) => {
    failure.value = error
  })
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
    <button
      v-for="kind in ['render', 'setup', 'loader', 'update', 'watch', 'bounded'] as const"
      :key="kind"
      @click="broken = kind"
    >
      {{ kind }} error
    </button>
    <button @click="failInHandler">handler error</button>
    <button @click="showFailedRequest">failed request</button>
    <i :data-title="broken === 'update' ? unprintable : ''">{{ content() }}</i>
    <SetupFails v-if="broken === 'setup'" />
    <NuxtErrorBoundary>
      <section><RenderFails v-if="broken === 'bounded'" /></section>
      <template #error><p data-testid="bounded">не показать</p></template>
    </NuxtErrorBoundary>
    <LoaderFails v-if="broken === 'loader'" />
    <button @click="ask('/api/about')">api</button>
    <button @click="ask('/api/removed')">removed api</button>
  </div>
</template>
