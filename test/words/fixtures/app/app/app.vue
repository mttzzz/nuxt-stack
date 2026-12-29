<script setup lang="ts">
import { useNewVersion } from '@mttzzz/nuxt-stack/version'

/* The portal without the module is built from the same files. */
const i18n = useI18nIfAny()
const toast = useToast()

useNewVersion({
  notify({ reload }) {
    toast.add({
      id: 'new-version',
      title: i18n?.t('newVersion') ?? '',
      duration: 0,
      actions: [{ label: 'OK', onClick: () => reload() }],
    })
  },
})
if (i18n !== undefined) useHead({ htmlAttrs: { lang: i18n.locale } })
</script>

<template>
  <UApp>
    <nav
      v-if="i18n"
      style="position: fixed; right: 0; bottom: 0; z-index: 9"
    >
      <button
        v-for="code in ['en', 'ru', 'es', 'gb', 'de']"
        :key="code"
        type="button"
        :data-testid="`to-${code}`"
        @click="i18n.setLocale(code)"
      >
        {{ code }}
      </button>
    </nav>
    <NuxtPage />
  </UApp>
</template>
