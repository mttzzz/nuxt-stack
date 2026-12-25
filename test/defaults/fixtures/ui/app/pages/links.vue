<script setup lang="ts">
/* Адреса, чей код взялся качать Nuxt. Последние две ссылки качают его, едва показались: по ним видно, что до остальных дело уже дошло бы. */
const prefetched = ref<string[]>([])
useNuxtApp().hook('link:prefetch', (path) => {
  prefetched.value.push(path)
})
</script>

<template>
  <div class="flex flex-col items-start gap-4 p-8">
    <NuxtLink to="/target">простая</NuxtLink>
    <ULink to="/target">ссылка</ULink>
    <UButton
      to="/target"
      label="кнопка"
    />
    <UNavigationMenu :items="[{ label: 'пункт меню', to: '/target' }]" />
    <NuxtLink
      to="/visible?by=nuxt"
      prefetch-on="visibility"
    >
      видимая
    </NuxtLink>
    <ULink
      to="/visible?by=ui"
      prefetch-on="visibility"
    >
      видимая из Nuxt UI
    </ULink>
    <output data-testid="prefetched">{{ prefetched.join(' ') }}</output>
  </div>
</template>
