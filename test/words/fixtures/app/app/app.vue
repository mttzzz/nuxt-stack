<script setup lang="ts">
/* The portal without the module is built from the same files. */
const i18n = useI18nIfAny()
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
