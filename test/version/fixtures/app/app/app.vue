<script setup lang="ts">
import { useNewVersion, whenBuildChecked } from '../../../../../src/version/index.ts'

const flags = window.fixtureFlags ?? {}
const release = useRuntimeConfig().public.release
const draft = ref('')
const busy = ref(false)
const update = shallowRef<() => void>()

if (!flags.silent) {
  useNewVersion({
    notify({ reload }) {
      report('notify')
      update.value = reload
    },
    canReload: flags.noCanReload
      ? undefined
      : (reason) => {
          report(`asked:${reason}`)
          return !busy.value
        },
  })
}
useNuxtApp().hook('app:manifest:update', () => report('manifest'))
/* Охрана на всё приложение, а не на страницу: например, пока грузится файл. */
if (flags.appGuard) onMounted(() => addEventListener('beforeunload', (event) => event.preventDefault()))
</script>

<template>
  <p data-testid="release">{{ release }}</p>
  <button @click="whenBuildChecked().then((status) => report(`status:${status}`))">check build</button>
  <input
    v-model="draft"
    data-testid="draft"
  />
  <input
    v-model="busy"
    type="checkbox"
    data-testid="busy"
  />
  <button
    v-if="update"
    data-testid="update"
    @click="update()"
  >
    update
  </button>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
