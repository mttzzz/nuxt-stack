<script setup lang="ts">
/* THE TOP OF A SIDEBAR, in the header slot of `UDashboardSidebar`: the logo, the theme, the collapse. A collapsed sidebar is 4rem wide, so
   the row becomes one column: the button that opens the sidebar stays at its height, the theme goes under it, and the header grows for them
   (`dashboardSidebar` in `src/defaults/interface.ts`). In the phone menu Nuxt UI hides the collapse button itself. */

import { computed } from 'vue'

import { UDashboardSidebarCollapse, UTooltip } from '#components'

import ThemeButton from './theme-button.vue'

const { collapsed = false } = defineProps<{ collapsed?: boolean }>()
const side = computed(() => (collapsed ? 'right' : 'bottom'))
const words = computed(() => (collapsed ? 'Развернуть меню' : 'Свернуть меню'))
</script>

<template>
  <div
    :data-nuxt-stack-sidebar-top="collapsed ? 'collapsed' : 'open'"
    :class="
      collapsed
        ? 'grid w-full grid-rows-[var(--ui-header-height)] justify-items-center'
        : 'flex w-full min-w-0 items-center gap-0.5'
    "
  >
    <div :class="collapsed ? 'row-start-3 max-w-full overflow-hidden' : 'flex min-w-0 flex-1 items-center *:min-w-0'">
      <slot :collapsed="collapsed" />
    </div>
    <ThemeButton
      :side="side"
      :class="collapsed && 'row-start-2 -mt-2.5'"
    />
    <UTooltip
      :text="words"
      :content="{ side }"
    >
      <UDashboardSidebarCollapse
        :aria-label="words"
        :class="collapsed && 'row-start-1 self-center'"
      />
    </UTooltip>
  </div>
</template>
