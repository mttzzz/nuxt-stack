<script setup lang="ts">
import { useNewVersion } from '@mttzzz/nuxt-stack/version'
import { ru } from '@nuxt/ui/locale'
import { useMutation } from '@tanstack/vue-query'

/* `?own`: a project with a notice of its own, `?own=new-version`: under the id of ours; `?saving`: one that only names what it is writing; `?at`: where it has put its toasts; `?lifted`:
   it has raised them. */
const flags = new URLSearchParams(location.search)
const at = flags.get('at') as 'bottom-center' | 'top-right' | null
const toast = useToast()
const isBusy = ref(false)
if (flags.has('own')) {
  useNewVersion({
    notify: ({ reload }) =>
      toast.add({
        ...(flags.get('own') && { id: flags.get('own')! }),
        title: 'Своё уведомление',
        duration: 0,
        actions: [{ label: 'Загрузить', onClick: () => void reload() }],
      }),
  })
}
if (flags.has('saving')) useNewVersion({ isSaving: () => isBusy.value })

/* Between its steps no request is on its way. */
const done = Promise.withResolvers<void>()
const { mutate } = useMutation({ mutationFn: () => done.promise })
Object.assign(window, {
  act: {
    write: () => mutate(),
    finish: () => done.resolve(),
    busy: (value: boolean) => (isBusy.value = value),
    fail: () => $fetch('/api/save', { method: 'POST' }).catch(() => {}),
    tell: (duration: number) => toast.add({ id: 'own', title: 'Сохранено', duration }),
    go: (path: string) => navigateTo(path),
  },
})
</script>

<template>
  <UApp
    :locale="ru"
    :toaster="{ ...(at && { position: at }), ...(flags.has('lifted') && { ui: { viewport: 'mb-20 sm:w-[400px]' } }) }"
  >
    <NuxtPage />
  </UApp>
</template>
