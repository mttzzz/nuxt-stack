import { standTest } from '@mttzzz/nuxt-stack/test/e2e'
import { expect, test as base } from '@playwright/test'

const storage = process.env.STORAGE_HOST

export const test = standTest(base, {
  stack:
    storage === undefined
      ? undefined
      : {
          previewEnv: () => ({
            NUXT_DO_SPACES_URL: storage,
            NUXT_DO_SPACES_BUCKET: 'files',
            NUXT_DO_SPACES_FORCE_PATH_STYLE: 'true',
          }),
        },
  allow: process.env.ALLOW === undefined ? [] : [process.env.ALLOW],
})

export { expect }

/** Address of a foreign server: not loopback, and the browser would reach it were it not for the block. */
export const foreign = process.env.FOREIGN ?? ''

/** A request and a socket from the page: whatever happens to them, the test itself does not fail. */
export async function ask(page: import('@playwright/test').Page, url: string): Promise<string> {
  return page.evaluate(async (target) => {
    if (target.startsWith('ws')) {
      return new Promise<string>((resolve) => {
        const socket = new WebSocket(target)
        socket.onopen = () => socket.send('эхо')
        socket.onmessage = (event) => resolve(String(event.data))
        socket.onerror = () => resolve('отказ')
      })
    }
    try {
      return await (await fetch(target)).text()
    } catch {
      return 'отказ'
    }
  }, url)
}
