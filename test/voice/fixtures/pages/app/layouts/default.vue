<script setup lang="ts">
import VoiceAnnouncement from '@mttzzz/nuxt-stack/voice/announcement'

const route = useRoute()
const title = computed(() => String(route.meta.title ?? ''))
</script>

<template>
  <UDashboardGroup>
    <UDashboardSidebar collapsible>
      <template #header><span class="text-highlighted px-2 font-semibold">my-app</span></template>
      <UNavigationMenu
        :items="MENU"
        orientation="vertical"
        class="w-full"
      />
    </UDashboardSidebar>
    <UDashboardPanel>
      <template #header>
        <UDashboardNavbar :title="title" />
      </template>
      <template #body>
        <slot />
      </template>
    </UDashboardPanel>
    <VoiceAnnouncement :pages="MENU" />
  </UDashboardGroup>
</template>
