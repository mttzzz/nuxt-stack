import { definePlugin } from 'nitro'

/* Without its settings the portal does not start, as in production. The log is everything the server was asked for. */
export default definePlugin((nitroApp) => {
  if (import.meta.prerender) return
  if (!process.env.FIXTURE_ORIGIN) throw new Error('не задан FIXTURE_ORIGIN')
  /* This variable tells the server not to take jobs from the queue. */
  if (process.env.NUXT_TEST_MODE !== '1') console.log('[jobs] беру задачи')
  if (process.env.FIXTURE_KEY) console.log('[key] настоящий ключ')
  const { fetch } = nitroApp
  nitroApp.fetch = async (request) => {
    const body = request.body === null ? '' : ` ${JSON.stringify(await request.clone().text())}`
    console.log(`[request] ${request.method} ${new URL(request.url).pathname}${body}`)
    return fetch(request)
  }
})
