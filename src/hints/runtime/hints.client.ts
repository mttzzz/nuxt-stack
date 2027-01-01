import { defineNuxtPlugin } from 'nuxt/app'

import { importQuietly } from '../../sentry/runtime/utils/quiet-import.ts'

/* The code of the hints comes with the first move of a mouse or the first step of the keyboard: a phone never asks for it. */
const WANTED = ['pointerover', 'keydown'] as const
const AGAIN_MS = 10_000

export default defineNuxtPlugin(() => {
  async function load(by: 'mouse' | 'keyboard'): Promise<void> {
    try {
      const { startHints } = await importQuietly(() => import('./start.ts'))
      startHints(by)
    } catch {
      setTimeout(listen, AGAIN_MS)
    }
  }
  function wake(event: PointerEvent | KeyboardEvent): void {
    if ('key' in event ? event.key !== 'Tab' : event.pointerType === 'touch') return
    for (const type of WANTED) removeEventListener(type, wake, true)
    void load('key' in event ? 'keyboard' : 'mouse')
  }
  function listen(): void {
    for (const type of WANTED) addEventListener(type, wake, true)
  }
  listen()
})
