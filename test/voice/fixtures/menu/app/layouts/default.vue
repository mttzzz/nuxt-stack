<script setup lang="ts">
import SidebarMenu from '@mttzzz/nuxt-stack/sidebar/menu'
import SidebarTop from '@mttzzz/nuxt-stack/sidebar/top'
import { openVoice } from '@mttzzz/nuxt-stack/voice/client'
import VoiceMenu from '@mttzzz/nuxt-stack/voice/menu'

import { PAGES } from '~/menu'

const route = useRoute()
/* `?announce`: a portal that announces. Not in the first screen: its weight is not the menu's. */
const Announcement = defineAsyncComponent(() => import('@mttzzz/nuxt-stack/voice/announcement'))
const isAnnouncing = 'announce' in route.query
/* `?after`: a layout that draws the page before its sidebar. */
const isAfter = 'after' in route.query
/* A portal that gives its sidebar another key, or takes it away. */
const build = ref(0)
Object.assign(globalThis, { rebuild: () => (build.value += 1), remove: () => (build.value = -1) })
/* The drawer of a phone. */
const isMenuOpen = ref(false)
function closeAndSay(): void {
  isMenuOpen.value = false
  openVoice()
}
function goAndSay(): void {
  void navigateTo('/orders?own=')
  openVoice()
}
/* What the portal has on the screen besides the page itself. */
const attach = () =>
  route.path === '/transactions' ? [{ icon: 'i-lucide-calendar', label: 'Период', value: 'Декабрь 2026' }] : []
</script>

<template>
  <UDashboardGroup>
    <slot v-if="isAfter" />
    <UDashboardSidebar
      v-if="build >= 0"
      :id="`menu-${build}`"
      :key="build"
      v-model:open="isMenuOpen"
      collapsible
      :default-size="20"
      data-testid="sidebar"
    >
      <template #header="{ collapsed }">
        <SidebarTop :collapsed="collapsed">
          <strong
            v-if="!collapsed"
            class="truncate text-highlighted"
          >
            my-app
          </strong>
        </SidebarTop>
      </template>
      <template #default="{ collapsed }">
        <SidebarMenu
          :items="PAGES"
          :collapsed="collapsed"
        />
        <template v-if="'own' in route.query">
          <UButton
            label="Кнопка в меню"
            @click="openVoice()"
          />
          <UButton
            label="Закрыть меню и сказать"
            @click="closeAndSay"
          />
          <UButton
            label="Уйти и сказать"
            @click="goAndSay"
          />
        </template>
      </template>
      <template #footer="{ collapsed }">
        <VoiceMenu
          :collapsed="collapsed"
          :pages="PAGES"
          :attach="attach"
          :greeting="'greet' in route.query ? 'О заявках пишите в «Чаты».' : undefined"
        />
      </template>
    </UDashboardSidebar>
    <slot v-if="!isAfter" />
    <Announcement
      v-if="isAnnouncing"
      :pages="PAGES"
    />
  </UDashboardGroup>
</template>
