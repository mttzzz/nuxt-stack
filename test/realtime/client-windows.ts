import type { Browser } from 'playwright-core'

/* Tabs as a person has them. Playwright keeps each of its pages in sight, so that none is ever hidden or frozen: these are Chromium's own,
   in a context Playwright does not know of. */

interface Reply {
  id?: number
  result?: Record<string, unknown>
  error?: { message: string }
}

const SILENT_MS = 15_000

export async function openWindow(browser: Browser, { origin, user }: { origin: string; user: string }) {
  const root = await browser.newBrowserCDPSession()
  const { browserContextId } = await root.send('Target.createBrowserContext')
  await root.send('Storage.setCookies', { browserContextId, cookies: [{ name: 'user', value: user, url: origin }] })
  const waiting = new Map<number, (reply: Reply) => void>()
  let last = 0
  root.on('Target.receivedMessageFromTarget', ({ message }) => {
    const reply: Reply = JSON.parse(message)
    if (reply.id !== undefined) waiting.get(reply.id)?.(reply)
  })

  return {
    allowNotices: () =>
      root.send('Browser.grantPermissions', { browserContextId, origin, permissions: ['notifications'] }),
    /** A new tab over the others. */
    async open(url: string) {
      const { targetId } = await root.send('Target.createTarget', { url, browserContextId })
      const { sessionId } = await root.send('Target.attachToTarget', { targetId, flatten: false })
      async function send(method: string, params: object = {}): Promise<Record<string, unknown>> {
        last += 1
        const id = last
        const reply = await new Promise<Reply>((resolve, reject) => {
          const timer = setTimeout(() => {
            reject(new Error(`${method}: вкладка молчит`))
          }, SILENT_MS)
          waiting.set(id, (answer) => {
            clearTimeout(timer)
            waiting.delete(id)
            resolve(answer)
          })
          root
            .send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method, params }) })
            .catch(reject)
        })
        if (reply.error) throw new Error(`${method}: ${reply.error.message}`)
        return reply.result ?? {}
      }
      return {
        /** What a click on the tab does. */
        show: () => root.send('Target.activateTarget', { targetId }),
        freeze: () => send('Page.setWebLifecycleState', { state: 'frozen' }),
        resume: () => send('Page.setWebLifecycleState', { state: 'active' }),
        async evaluate<Result>(expression: string): Promise<Result> {
          const { result, exceptionDetails } = await send('Runtime.evaluate', {
            expression,
            awaitPromise: true,
            returnByValue: true,
          })
          if (exceptionDetails) throw new Error(JSON.stringify(exceptionDetails))
          return (result as { value: Result }).value
        },
      }
    },
    close: () => root.send('Target.disposeBrowserContext', { browserContextId }),
  }
}
