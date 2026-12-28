/* WHAT A PORTAL CALLS FROM CODE THAT IS ON EVERY PAGE: a plugin with its first read or its live signal, its own search. A portal takes it
   from `./client.ts`. It is a file of its own, and imports nothing that reads: a bundler puts a file whole into the entry chunk, which the
   sign-in page loads too, with all that any part of the portal takes from it. */

import type { QueryClient } from '@tanstack/vue-query'
import { nextTick } from 'vue'

import type { VoiceSummary } from './types.ts'

/** The summary is the root: invalidating it (a live signal of the project) reads again everything of voice that is on screen. */
export const voiceKeys = {
  summary: ['nuxt-stack', 'voice'],
  messages: ['nuxt-stack', 'voice', 'messages'],
  news: ['nuxt-stack', 'voice', 'news'],
  inbox: ['nuxt-stack', 'voice', 'inbox'],
} as const

/** Puts the summary that came with the project's first read into the cache: the menu then asks nothing of its own at the start. */
export function seedVoice(client: QueryClient, summary: VoiceSummary): void {
  client.setQueryData(voiceKeys.summary, summary)
}

interface OpenMenu {
  open: (message?: number) => void
  isShown: () => boolean
}
/* The menus on the page: a phone draws a second one in its drawer. The one in sight answers `openVoice`: the panel of the other would lie
   behind the drawer. */
const menus = new Set<OpenMenu>()

function openInSight(message?: number): void {
  const all = [...menus]
  const menu = all.find(({ isShown }) => isShown()) ?? all[0]
  menu?.open(message)
}

/** Opens the chat with the team from the project's own button or search, on a message when given. Without the menu on the page it does
 *  nothing. */
export function openVoice(message?: number): void {
  /* The call often comes with the close of the drawer: once that is drawn, the menu in it is not the one in sight. */
  if (menus.size > 1) void nextTick(() => openInSight(message))
  else openInSight(message)
}

/** For a menu: it answers `openVoice` while it is on the page. Returns what takes it away. */
export function answerOpenVoice(menu: OpenMenu): () => void {
  menus.add(menu)
  return () => {
    menus.delete(menu)
  }
}
