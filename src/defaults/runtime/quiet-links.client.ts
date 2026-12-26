import { defineNuxtPlugin } from 'nuxt/app'

/* THE BROWSER'S ADDRESS BUBBLE lies in the lower corner while the mouse is over a link: in a portal that is the menu and the end of a list.
   Nothing but a missing `href` keeps it away, so a link inside the portal gives its address up while the mouse rests on it. A press and a key
   bring it back first: a new tab, the context menu, dragging and Enter find an ordinary link. A link to another site keeps its bubble: there
   the address says where one is being led. */

interface Quiet {
  link: HTMLAnchorElement
  href: string
  /** Attributes the link did not have: without `href` it would leave the keyboard and the screen reader. */
  added: string[]
}

const MARK = 'data-nuxt-stack-quiet'

/* A link that gets its address back becomes a visited one again, and the browser fades its colour in from black: `quiet-links.css` allows no
   transition while the mark says `back`. */
function giveBack({ link, href, added }: Quiet): void {
  /* Vue has set a new address meanwhile: that one is right. */
  if (!link.hasAttribute('href')) {
    link.setAttribute(MARK, 'back')
    link.setAttribute('href', href)
    /* Reading a style makes the browser apply it now, before the mark goes. */
    void getComputedStyle(link).color
  }
  /* After the address, as they were put before it went: the link is never out of the keyboard's reach, or it would lose the focus. */
  for (const name of added) link.removeAttribute(name)
}

export default defineNuxtPlugin(() => {
  let quiet: Quiet | undefined
  /* The mouse has gone, the look of the hover is still fading: the address would cut that short. */
  const fading = new Set<Quiet>()

  async function leave(): Promise<void> {
    if (quiet === undefined) return
    const left = quiet
    quiet = undefined
    fading.add(left)
    const fades = left.link.getAnimations({ subtree: true }).filter((animation) => animation instanceof CSSTransition)
    await Promise.allSettled(fades.map(({ finished }) => finished))
    if (fading.delete(left)) giveBack(left)
  }

  function restore(): void {
    if (quiet !== undefined) giveBack(quiet)
    quiet = undefined
    for (const left of fading) giveBack(left)
    fading.clear()
  }

  function onMove({ target, pointerType, buttons }: PointerEvent): void {
    /* A finger shows no bubble; with a button down the link is being pressed or dragged. */
    if (pointerType !== 'mouse' || buttons !== 0 || !(target instanceof Element)) return
    const link = target.closest('a')
    if (link !== null && link === quiet?.link && !link.hasAttribute('href')) return
    void leave()
    if (!(link instanceof HTMLAnchorElement)) return
    const back = [...fading].find((left) => left.link === link)
    if (back !== undefined) {
      fading.delete(back)
      if (!link.hasAttribute('href')) {
        quiet = back
        return
      }
      giveBack(back)
    }
    if (!link.hasAttribute('href') || link.origin !== location.origin) return
    const missing = { role: 'link', tabindex: '0', [MARK]: '' }
    const added = Object.entries(missing).filter(([name]) => !link.hasAttribute(name))
    quiet = { link, href: link.getAttribute('href')!, added: added.map(([name]) => name) }
    for (const [name, value] of added) link.setAttribute(name, value)
    link.removeAttribute('href')
  }

  /* In the capture phase: a handler of the page that stops the event is no reason to be left without an address. */
  const options = { capture: true, passive: true }
  document.addEventListener('pointerover', onMove, options)
  /* After a press the next move takes the address away again. */
  document.addEventListener('pointermove', onMove, options)
  document.addEventListener('pointerdown', restore, options)
  document.addEventListener('keydown', restore, options)
  /* Out of the window: there is no next element to say so. */
  document.addEventListener(
    'pointerout',
    ({ relatedTarget }) => {
      if (relatedTarget === null) void leave()
    },
    options,
  )
})
