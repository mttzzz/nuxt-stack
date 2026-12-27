<script setup lang="ts">
import PersonAvatar from '@mttzzz/nuxt-stack/avatars/person'
import VoiceMenu from '@mttzzz/nuxt-stack/voice/menu'

import { authClient } from '~/utils/auth'

const MENU = [{ label: 'Профиль', to: '/profile' }]
/* The browser knows the session, the server renders the page without it. */
const session = import.meta.client ? authClient.useSession() : undefined
const user = computed(() => session?.value.data?.user)
</script>

<template>
  <UDashboardGroup>
    <UDashboardSidebar>
      <template #default>
        <UNavigationMenu
          :items="MENU"
          orientation="vertical"
        />
      </template>
      <template #footer="{ collapsed }">
        <div class="flex w-full min-w-0 flex-col gap-2">
          <!-- Its height is held before the session is read. -->
          <div class="h-8">
            <ClientOnly>
              <div
                v-if="user"
                data-me
                class="flex items-center gap-2"
              >
                <PersonAvatar
                  :name="user.name"
                  :image="user.image"
                  size="sm"
                />
                <span class="truncate text-sm">{{ user.name }}</span>
              </div>
            </ClientOnly>
          </div>
          <VoiceMenu
            :collapsed="collapsed"
            :pages="MENU"
          />
        </div>
      </template>
    </UDashboardSidebar>
    <UDashboardPanel>
      <template #header><UDashboardNavbar title="Профиль" /></template>
      <template #body><slot /></template>
    </UDashboardPanel>
  </UDashboardGroup>
</template>
