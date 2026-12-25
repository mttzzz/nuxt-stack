<script setup lang="ts">
import { useNewVersion, whenBuildChecked } from '../../../../../src/version/index.ts'

const flags = window.fixtureFlags ?? {}
const release = useRuntimeConfig().public.release
const draft = ref('')
const busy = ref(false)
const update = shallowRef<() => boolean>()

if (!flags.silent) {
  useNewVersion({
    notify({ reload }) {
      report('notify')
      update.value = reload
    },
    ...(flags.isSaving && { isSaving: () => busy.value }),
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
/* Как пишет страница проекта: ответ не ждут, отказ показывают. */
const save = (keepalive = false) => $fetch('/api/save', { method: 'POST', keepalive }).catch(() => report('refused'))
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
  <button @click="save()">save</button>
  <button @click="save(true)">save in passing</button>
  <button
    v-if="update"
    data-testid="update"
    @click="report(`reload:${update()}`)"
  >
    update
  </button>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
