import { expect, test as base } from '@playwright/test'

import { standTest } from '@mttzzz/nuxt-stack/test/e2e'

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

/** Адрес чужого сервера: не loopback, и браузер достал бы до него, не стой запрет. */
export const foreign = process.env.FOREIGN ?? ''

/** Запрос и сокет со страницы: что бы с ними ни стало, сам тест не падает. */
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
