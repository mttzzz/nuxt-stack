<template>
  <UApp :locale="ru">
    <NuxtLayout><NuxtPage /></NuxtLayout>
  </UApp>
</template>

<script setup lang="ts">
import { useNewVersion } from '@mttzzz/nuxt-stack/version'
import { ru } from '@nuxt/ui/locale'

const toast = useToast()
useNewVersion({
  notify: ({ reload }) =>
    toast.add({
      title: 'Вышла новая версия',
      duration: 0,
      actions: [{ label: 'Обновить', onClick: () => void reload() }],
    }),
})
</script>
