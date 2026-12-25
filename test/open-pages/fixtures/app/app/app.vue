<script setup lang="ts">
/* The order is intentional: a search ban placed after a function template does not get into
   the empty shell, but must get into a drawn page. */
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
