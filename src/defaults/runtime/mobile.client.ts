import { defineNuxtPlugin, useHead } from 'nuxt/app'
import { type ShallowRef, shallowRef } from 'vue'

import { importQuietly } from '../../sentry/runtime/utils/quiet-import.ts'
import { makeRoomAtOnce } from './room-at-once.ts'

/* iOS uses this bar to paint the status bar of the Home Screen icon app. Without it the status bar keeps
   forever the color the app launched with: the full-screen loading screen provides it, and after a theme
   change it no longer changes. It is almost transparent: through such a bar iOS uses the page background.
   An opaque one under the page does not help. */
function addStatusStrip(): void {
  const strip = document.createElement('div')
  strip.className = 'nuxt-stack-status-strip'
  strip.setAttribute('aria-hidden', 'true')
  document.body.append(strip)
}

/* iPhone zooms the page in on a field smaller than 16 px, and the page stays zoomed. A scale limit prevents
   this; iPhone only: on Android it would stop the person from zooming the page themselves. Done via `useHead`:
   Nuxt would revert an edit of the tag itself at startup. */
function keepScale(): ShallowRef<string> | undefined {
  const written = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')?.content
  if (written === undefined) return undefined
  const content = shallowRef(written.includes('maximum-scale') ? written : `${written}, maximum-scale=1`)
  useHead({ meta: [{ name: 'viewport', content }] })
  return content
}

export default defineNuxtPlugin(() => {
  const isPhone = navigator.userAgent.includes('iPhone')
  const scale = isPhone ? keepScale() : undefined
  /* The condition is in the script: in styles, `display-mode` does not match in the icon app. An app of a site without a manifest says
     `browser` there, and only iOS's own property tells of it. */
  const isInstalled =
    matchMedia('(display-mode: standalone)').matches || ('standalone' in navigator && navigator.standalone === true)
  if (isInstalled) addStatusStrip()
  const root = document.documentElement
  /* A finger on the header drags the whole page, shell and all. In a tab the same gesture reloads it, so only here.
     An iPad calls itself a Mac, which has no touch. */
  const isApple = navigator.maxTouchPoints > 1 && /iPhone|iPad|Macintosh/u.test(navigator.userAgent)
  if (isInstalled && isApple) root.style.overscrollBehavior = 'none'

  /* Without a touch there is no keyboard on the screen: a computer does not even ask for the code. It comes beside the page, and if it does not,
     it is asked for again by the next field. */
  const viewport = globalThis.visualViewport
  /* Both are asked: a tablet with a mouse says the first, WebKit that only plays a phone in a test the second. */
  const hasTouch = navigator.maxTouchPoints > 0 || matchMedia('(any-pointer: coarse)').matches
  if (!viewport || !hasTouch) return
  const device = {
    isPhone,
    isInstalled,
    isApple,
    scale,
    roomSheet: isPhone && isInstalled ? makeRoomAtOnce() : undefined,
  }
  async function load(): Promise<void> {
    try {
      const { followKeyboard } = await importQuietly(() => import('./keyboard.ts'))
      followKeyboard(viewport!, device)
    } catch {
      document.addEventListener('focusin', () => void load(), { once: true })
    }
  }
  void load()
})
