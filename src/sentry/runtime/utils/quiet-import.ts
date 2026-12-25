/* FAILURE OF A CHUNK THE PAGE WORKS WITHOUT. Vite announces every failed `import()` with a window event, and on it both the deploy guard
   and Nuxt itself reload the tab. Our own failure can only be recognized by the error itself: Safari does not name the file in it, and
   `import()` delivers it after the event. So while the chunk is loading, the event is held back: our own goes to nobody, others go to
   everyone they were going to. The dispatch itself is intercepted: a window listener is not first here, and Chromium does not let even
   `capture` go ahead. */

/* Our own error gets from the event to the caller in a couple of microtask queue steps; there is a margin
   here. Not a timer: before it fired, the page would have time to respond to its own failure itself. */
const STEPS = 10

/** An `import()` whose failure only the caller learns about. */
export async function importQuietly<T>(load: () => Promise<T>): Promise<T> {
  const dispatch = window.dispatchEvent.bind(window)
  let failure: unknown

  window.dispatchEvent = (event: Event & { payload?: unknown }) => {
    const pass = (): boolean => dispatch(event)
    /* A style cannot wait: Nuxt responds to such an event immediately, so that the page opens even without it. */
    if (event.type !== 'vite:preloadError' || String(event.payload).includes('preload CSS')) return pass()
    let steps = 0
    function step(): void {
      if ((steps += 1) < STEPS) queueMicrotask(step)
      else if (event.payload !== failure) pass()
    }
    step()
    return true
  }
  try {
    return await load()
  } catch (error) {
    failure = error
    throw error
  } finally {
    window.dispatchEvent = dispatch
  }
}
