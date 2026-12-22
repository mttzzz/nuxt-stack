<script setup lang="ts">
import { describeFailure } from '@mttzzz/nuxt-stack/errors'

/* Каждый вызов помечен ключом: сервер считает, сколько раз тот пришёл. */
await useAsyncData('ssr', async () => {
  await $fetch('/api/fail?key=ssr').catch(() => {})
  await $fetch('/api/fail?key=ssr-retry', { retry: 2 }).catch(() => {})
  await globalThis.$fetch('/api/fail?key=ssr-global').catch(() => {})
  return true
})
await useFetch('/api/fail?key=ssr-use-fetch')

const report = ref('')

onMounted(async () => {
  const own = $fetch.create({ headers: { 'x-client': 'own' } })
  await $fetch('/api/fail?key=client').catch(() => {})
  await $fetch('/api/fail?key=client-retry', { retry: 2 }).catch(() => {})
  await own('/api/fail?key=client-own').catch(() => {})
  await $fetch.raw('/api/fail?key=client-raw').catch(() => {})
  await globalThis.$fetch('/api/fail?key=client-global').catch(() => {})

  const failed = (error: unknown) => {
    const { cause: _cause, data: _data, offline: _offline, ...failure } = describeFailure(error)
    return failure
  }
  report.value = JSON.stringify({
    refuse: await $fetch('/api/refuse', { method: 'POST' }).catch(failed),
    validate: await $fetch('/api/validate', { method: 'POST', body: {} }).catch(failed),
    crash: await $fetch('/api/crash').catch(failed),
  })
})
</script>

<template>
  <pre id="report">{{ report }}</pre>
</template>
