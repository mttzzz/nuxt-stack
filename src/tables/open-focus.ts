import { hasKeys } from '../has-keys.ts'

/* A window over a list takes the focus itself where there are no keys: Reka would give it to the search, and the phone's keyboard would cover the list. */
export function onListAutoFocus(event: Event): void {
  if (hasKeys()) return
  event.preventDefault()
  /* Reka speaks of the box that places the window; the window itself is inside. */
  const box = event.target
  if (box instanceof HTMLElement) box.querySelector<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true })
}
