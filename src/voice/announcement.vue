<script setup lang="ts">
/* THE ENTRY SHOWN ONCE, in a window over the portal: a project that announces puts this into its layout. Only the decision is in the first
   screen; the window comes after it. It waits a second, then for a visible tab with no dialog open, and only then asks the server, which
   says yes to exactly one tab of a person. */

import { type Component, onMounted, onScopeDispose, shallowRef, watch } from 'vue'

import { rememberSaid } from '../errors/said.ts'
import { reachableNews, request, useVoiceSummary, type VoicePage } from './client.ts'
import type { VoiceAnnouncement } from './types.ts'

const { pages } = defineProps<{
  /** The pages of the portal's menu: an entry whose `to` is not among them is not shown. */
  pages: VoicePage[]
}>()

const AFTER_MS = 1000
const LOOK_MS = 500
const CLAIM_MS = 30_000

/* `true` for exactly one tab of a person: that one shows the window. Not in `./data.ts`: a layout that announces would take the calls of the
   pages into every first screen with it. */
const claimShown = async (id: number): Promise<boolean> =>
  (
    await request<{ show: boolean }>(`/api/voice/announcements/${String(id)}/shown`, {
      method: 'POST',
      timeout: CLAIM_MS,
    })
  ).show

const summary = useVoiceSummary()
const Window = shallowRef<Component>()
const shown = shallowRef<VoiceAnnouncement>()
const open = shallowRef(false)

/* Aborted when the project takes the part off the screen. */
const gone = new AbortController()
onScopeDispose(() => gone.abort())

const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/* A popover, a panel from the side, the phone menu: whatever says it is a dialog and is drawn. */
const isDialogOpen = (): boolean =>
  [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog[open]')].some(
    (element) => element.getClientRects().length > 0,
  )

async function quiet(): Promise<void> {
  while (!gone.signal.aborted && (document.visibilityState !== 'visible' || isDialogOpen())) {
    // oxlint-disable-next-line no-await-in-loop -- waiting for the screen to be free is the point
    await pause(LOOK_MS)
  }
}

async function present(announcement: VoiceAnnouncement): Promise<void> {
  await pause(AFTER_MS)
  /* Before the question to the server: a window that did not load would be spent. */
  const module = await import('./announcement-window.vue')
  await quiet()
  if (gone.signal.aborted || !(await claimShown(announcement.id))) return
  await quiet()
  if (gone.signal.aborted) return
  Window.value = module.default
  shown.value = announcement
  open.value = true
}

/* The ids this tab has already taken up. */
const taken = new Set<number>()

onMounted(() => {
  watch(
    () => summary.data.value,
    (data) => {
      const announcement = data?.announcement
      if (!announcement || data.isVisit || taken.has(announcement.id) || !reachableNews([announcement], pages).length)
        return
      taken.add(announcement.id)
      /* A failed load or question: nobody asked, so nothing speaks of it (`watchSession` included), the next opening of the portal asks
         again. */
      present(announcement).catch(rememberSaid)
    },
    { immediate: true },
  )
})
</script>

<template>
  <component
    :is="Window"
    v-if="shown"
    v-model:open="open"
    :entry="shown"
  />
</template>
