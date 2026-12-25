import { defineNuxtPlugin, useHead } from 'nuxt/app'

import { type KeyboardMemory, rememberKeyboard, visibleAreaOf } from './visible-area.ts'

/* While the person is typing, the shell and the dialogs sit on the visible part of the page: `--view-top` and
   `--view-h` (defaults are in mobile.css). With no field focused we hold nothing, whatever the numbers say:
   after the keyboard is closed, iOS leaves an offset (WebKit 297779), and after a rotation, a wrong height
   (WebKit 218983). */
const FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])'

/* The keyboard takes about this long to slide: we re-read the numbers once more, and until then still treat
   the field just left as active — otherwise the submit button slips out from under the finger. */
const SETTLE_MS = 400

/* The height memory survives a restart, but the glitch after a rotation does not: it lasts as long as the session. */
const KEYBOARDS = 'nuxt-stack:keyboards'
const TURNED = 'nuxt-stack:screen-turned'

/* Storage may be unavailable: then a margin is used instead of the memory. */
function readKeyboards(): KeyboardMemory {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEYBOARDS) ?? '{}')
    if (typeof saved !== 'object' || saved === null) return {}
    return Object.fromEntries(Object.entries(saved).filter(([, height]) => typeof height === 'number'))
  } catch {
    return {}
  }
}
function save(storage: () => Storage, key: string, value: string): void {
  try {
    storage().setItem(key, value)
  } catch {}
}
function wasTurned(): boolean {
  try {
    return sessionStorage.getItem(TURNED) !== null
  } catch {
    return false
  }
}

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
function keepScale(): void {
  const content = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')?.content
  if (content === undefined || content.includes('maximum-scale')) return
  useHead({ meta: [{ name: 'viewport', content: `${content}, maximum-scale=1` }] })
}

const isInField = (): boolean => document.activeElement?.matches(FIELD) === true

export default defineNuxtPlugin(() => {
  const isPhone = navigator.userAgent.includes('iPhone')
  if (isPhone) keepScale()
  /* The condition is in the script: in styles, `display-mode` does not match in the icon app. */
  const isInstalled = matchMedia('(display-mode: standalone)').matches
  if (isInstalled) addStatusStrip()

  const viewport = globalThis.visualViewport
  if (!viewport) return
  const root = document.documentElement
  const isPhoneApp = isPhone && isInstalled
  let keyboards = isPhoneApp ? readKeyboards() : {}
  let isTurned = isPhoneApp && wasTurned()
  let leftAt = Number.NEGATIVE_INFINITY
  let settle: ReturnType<typeof setTimeout> | undefined

  function read(): void {
    const isTyping = isInField() || performance.now() - leftAt < SETTLE_MS
    const area = isTyping ? visibleAreaOf(viewport!, root.clientHeight, isTurned ? keyboards : undefined) : null
    const styles = area && {
      '--view-top': `${String(area.top)}px`,
      '--view-h': `${String(area.height)}px`,
      /* The keyboard covers the bar at the bottom of the screen. */
      '--safe-bottom': '0px',
    }
    for (const name of ['--view-top', '--view-h', '--safe-bottom'] as const) {
      if (styles) root.style.setProperty(name, styles[name])
      else root.style.removeProperty(name)
    }
  }
  /* The dialog above the keyboard got shorter, but its scroll position is unchanged: the tapped field would
     stay below its bottom edge. */
  let shownHeight = ''
  /* A rotated iPhone counts only the bar above the keys as covered and does not shift the page to the field.
     The shell and the dialogs sit on the visible part by themselves, but a page without them (sign-in) has
     nowhere to scroll: we add room at the bottom. Once per field — after that the person scrolls on their own. */
  let revealed: Element | null = null
  function revealField(): void {
    const field = document.activeElement
    const height = Number.parseFloat(root.style.getPropertyValue('--view-h'))
    /* If the phone reported the correct height, then it has also shifted the page to the field itself. */
    const isWrong = viewport!.height - height > 1
    if (!isInField() || field === null || !isWrong) {
      revealed = null
      document.body.style.paddingBottom = ''
      return
    }
    if (field === revealed) return
    revealed = field
    const box = field.getBoundingClientRect()
    const top = box.top - (viewport!.pageTop - scrollY)
    if (top + box.height <= height) return
    document.body.style.paddingBottom = `${String(root.clientHeight - height)}px`
    scrollBy({ top: top + box.height / 2 - height / 2, behavior: 'instant' })
  }
  function onSettled(): void {
    /* Not on every event: the memory would end up with a height from the middle of closing. */
    if (isPhoneApp && !isTurned && isInField()) {
      const known = rememberKeyboard(keyboards, viewport!, root.clientHeight)
      if (known !== keyboards) save(() => localStorage, KEYBOARDS, JSON.stringify(known))
      keyboards = known
    }
    read()
    const height = root.style.getPropertyValue('--view-h')
    if (height !== '' && height !== shownHeight) document.activeElement?.scrollIntoView({ block: 'nearest' })
    shownHeight = height
    if (isTurned) revealField()
  }
  function onChange(): void {
    read()
    clearTimeout(settle)
    settle = setTimeout(onSettled, SETTLE_MS)
  }

  if (isPhoneApp) {
    matchMedia('(orientation: portrait)').addEventListener('change', () => {
      isTurned = true
      save(() => sessionStorage, TURNED, '1')
    })
  }
  viewport.addEventListener('resize', onChange)
  viewport.addEventListener('scroll', onChange)
  document.addEventListener('focusin', onChange)
  document.addEventListener('focusout', () => {
    leftAt = performance.now()
    onChange()
  })
})
