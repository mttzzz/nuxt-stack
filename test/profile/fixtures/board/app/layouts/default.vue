<script setup lang="ts">
import VoiceMenu from '@mttzzz/nuxt-stack/voice/menu'

import { currentPortal } from '../data/current'

const portal = currentPortal()
const hasVoice = useRuntimeConfig().public.hasVoice
</script>

<template>
  <UDashboardGroup>
    <UDashboardSidebar collapsible>
      <template #header
        ><span class="truncate font-semibold text-highlighted">{{ portal.title }}</span></template
      >
      <UNavigationMenu
        orientation="vertical"
        :items="portal.menu"
      />
      <template #footer="{ collapsed }">
        <VoiceMenu
          v-if="hasVoice"
          :collapsed="collapsed"
          :pages="[{ label: 'Профиль', to: '/' }]"
        />
      </template>
    </UDashboardSidebar>
    <UDashboardPanel>
      <template #header>
        <UDashboardNavbar
          title="Профиль"
          :toggle="{ class: 'max-sm:size-10 max-sm:justify-center' }"
        />
      </template>
      <template #body><slot /></template>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
