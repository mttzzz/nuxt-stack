<script setup lang="ts">
/* Порядок намеренный: запрет поиска после шаблона-функции в пустую оболочку не попадает, а в нарисованную страницу обязан. */
useHead({ titleTemplate: (title) => (title ? `${title} · my-app` : 'my-app') })
useSeoMeta({ robots: 'noindex' })

const isWaiting = import.meta.server && useRuntimeConfig().trouble === 'blank'

/* As a portal does it at its root: who is signed in, and a subscription of its own that lets go with its scope. */
authClient.useSession()
useBus(() => {})
if (import.meta.server) {
  const session = authClient.$store.atoms.session!
  Reflect.set(globalThis, 'fixtureListeners', () => ({ bus: busSize(), session: session.lc }))
}
</script>

<template>
  <UApp>
    <p v-if="isWaiting">Проверяем вход</p>
    <NuxtLayout v-else>
      <NuxtPage />
    </NuxtLayout>
  </UApp>
</template>
