/* A PAGE, ONE FOR ALL GUESTS: rendered on the first request and kept as long as the process lives. Not at
   startup: the same image has roles without pages, and pod readiness must not wait for it. */

/* A guest waits no longer: by then they would already have had the empty shell with the app. The rendering is still completed. */
const PATIENCE_MS = 1_000
/* A page does not take longer than this to render: one that does is waiting for something that will
   not exist on the server. */
const LIMIT_MS = 10_000
/* A broken one is not rendered anew for every guest. */
const PAUSE_MS = 60_000

const after = (ms: number): Promise<undefined> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms, undefined).unref()
  })

/** The result, if it arrived within a second. */
export const patiently = <T>(work: Promise<T>): Promise<T | undefined> => Promise.race([work, after(PATIENCE_MS)])

/**
 * Returns the finished page, or `undefined` while there is none. The first requests wait for one rendering and
 * one second shared by all: whoever came later leaves immediately. `onFailure` receives a failure at most
 * once a minute.
 */
export function storedPage(
  draw: () => Promise<string>,
  onFailure: (error: unknown) => void,
): () => Promise<string | undefined> {
  let page: string | undefined
  let drawing: Promise<string | undefined> | undefined

  async function store(): Promise<string | undefined> {
    try {
      page = await Promise.race([draw(), after(LIMIT_MS)])
      if (page === undefined) throw new Error(`страница не нарисовалась за ${String(LIMIT_MS / 1000)} с`)
    } catch (error) {
      onFailure(error)
      setTimeout(() => {
        drawing = undefined
      }, PAUSE_MS).unref()
    }
    return page
  }

  return async () => {
    if (page !== undefined) return page
    drawing ??= patiently(store())
    return drawing
  }
}
