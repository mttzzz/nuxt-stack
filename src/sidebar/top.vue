<script setup lang="ts">
/* THE TOP OF A SIDEBAR, in the header slot of `UDashboardSidebar`: the logo, the theme, the collapse. A collapsed sidebar is 4rem wide, so
   the row becomes one column: the button that opens the sidebar stays at its height, the theme goes under it, and the header grows for them
   (`dashboardSidebar` in `src/defaults/interface.ts`). In the phone menu Nuxt UI hides the collapse button itself. */

import { useNuxtApp, useRouter } from 'nuxt/app'
import { computed, nextTick, onBeforeUnmount, onMounted, useTemplateRef } from 'vue'

import { UDashboardSidebarCollapse, UTooltip } from '#components'

import { say } from '../words/sidebar/index.ts'
import ThemeButton from './theme-button.vue'

const { collapsed = false } = defineProps<{ collapsed?: boolean }>()
const side = computed(() => (collapsed ? 'right' : 'bottom'))
const words = computed(() => (collapsed ? say.expand : say.collapse))

/* The drawer of a phone closes when the address changes. A link to the page already open changes nothing, and the drawer stayed over it, as
   if the press had been lost. Only a press counts: a page that writes its own address again must not take the menu away. */
const root = useTemplateRef<HTMLElement>('root')
const nuxtApp = useNuxtApp()
const router = useRouter()
let isPressed = false
function press(): void {
  isPressed = true
  setTimeout(() => {
    isPressed = false
  })
}
let stopWatching: (() => void) | undefined
onMounted(() => {
  document.addEventListener('click', press, true)
  stopWatching = router.afterEach(async (to, from, failure) => {
    if (!isPressed || failure === undefined || to.fullPath !== from.fullPath) return
    /* A project may have closed the drawer itself: the hook would open it again. */
    await nextTick()
    /* The sidebar of a computer is on the page too, and it is in no drawer. */
    if (root.value?.closest('[role=dialog][data-state=open]')) void nuxtApp.callHook('dashboard:sidebar:toggle')
  })
})
onBeforeUnmount(() => {
  document.removeEventListener('click', press, true)
  stopWatching?.()
})
</script>

<template>
  <div
    ref="root"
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
        class="justify-center pointer-coarse:min-h-(--press) pointer-coarse:min-w-(--press)"
        :class="collapsed && 'row-start-1 self-center'"
      />
    </UTooltip>
  </div>
</template>
