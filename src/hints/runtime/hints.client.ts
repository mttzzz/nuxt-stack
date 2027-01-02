import { defineNuxtPlugin } from 'nuxt/app'

import { importQuietly } from '../../sentry/runtime/utils/quiet-import.ts'

/* The code of the hints comes with the first move of a mouse, the first step of the keyboard or the first tap on what has a hint of the project's
   own: a phone without them never asks for it. */
const WANTED = ['pointerover', 'keydown', 'pointerup'] as const
const AGAIN_MS = 10_000

export default defineNuxtPlugin(() => {
  async function load(by: PointerEvent | KeyboardEvent): Promise<void> {
    try {
      const { startHints } = await importQuietly(() => import('./start.ts'))
      startHints(by)
    } catch {
      setTimeout(listen, AGAIN_MS)
    }
  }
  function wake(event: PointerEvent | KeyboardEvent): void {
    const isTap =
      event.type === 'pointerup' &&
      event.target instanceof Element &&
      event.target.closest('[data-hint],[data-hint-cut]')
    if ('key' in event ? event.key !== 'Tab' : event.pointerType === 'touch' && !isTap) return
    for (const type of WANTED) removeEventListener(type, wake, true)
    void load(event)
  }
  function listen(): void {
    for (const type of WANTED) addEventListener(type, wake, true)
  }
  listen()
})
