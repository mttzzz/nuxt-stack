import { definePlugin } from 'nitro'

/* Без своих настроек портал не стартует, как и на проде. Журнал — всё, о чём сервер попросили. */
export default definePlugin((nitroApp) => {
  if (import.meta.prerender) return
  if (!process.env.FIXTURE_ORIGIN) throw new Error('не задан FIXTURE_ORIGIN')
  /* По этой переменной сервер не берёт задач из очереди. */
  if (process.env.NUXT_TEST_MODE !== '1') console.log('[jobs] беру задачи')
  if (process.env.FIXTURE_KEY) console.log('[key] настоящий ключ')
  const { fetch } = nitroApp
  nitroApp.fetch = async (request) => {
    const body = request.body === null ? '' : ` ${JSON.stringify(await request.clone().text())}`
    console.log(`[request] ${request.method} ${new URL(request.url).pathname}${body}`)
    return fetch(request)
  }
})
