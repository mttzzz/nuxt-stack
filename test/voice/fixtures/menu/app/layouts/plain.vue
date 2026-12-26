<!-- The same shell without voice: what the menu adds to the first screen is the difference. -->
<script setup lang="ts">
import SidebarMenu from '@mttzzz/nuxt-stack/sidebar/menu'
import SidebarTop from '@mttzzz/nuxt-stack/sidebar/top'

import { PAGES } from '~/menu'
</script>

<template>
  <UDashboardGroup>
    <UDashboardSidebar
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
      </template>
    </UDashboardSidebar>
    <slot />
  </UDashboardGroup>
</template>
