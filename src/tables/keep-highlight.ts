import type { Ref } from 'vue'

/**
 * Keeps a found row under Enter. When a list shrinks from under a resting mouse, the browser reports that the pointer has left it, and Reka drops the
 * highlight for good: Enter in the search field then does nothing. `Home` in that field is how a person would put it back.
 */
export function keepHighlight(panel: Readonly<Ref<HTMLElement | null>>, term: Readonly<Ref<string>>): () => void {
  return () => {
    const input = panel.value?.querySelector('input')
    if (term.value === '' || !input || input !== document.activeElement) return
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home' }))
  }
}
