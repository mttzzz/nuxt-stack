import { readFile } from 'node:fs/promises'

import { createLogger } from '@mttzzz/nuxt-stack/logger'
import { defineCachedFunction } from 'nitro/cache'
import { HTTPError } from 'nitro/h3'
import { createError, defineHandler, getRouterParam } from 'nuxt/server'
import { $fetch } from 'ofetch'

const logger = createLogger('fixture')

/* The external API answers 401 with a body that contains personal data, and the URL contains a key. */
const callUpstream = () => $fetch(`${process.env.UPSTREAM_URL}/v1/token?key=QUERY-SECRET`, { method: 'POST' })
const callUpstreamCached = defineCachedFunction(callUpstream, { name: 'upstream', maxAge: 60 })
const refuseCached = defineCachedFunction(
  async () => {
    throw createError({ statusCode: 404, message: 'cached refusal' })
  },
  { name: 'refusal', maxAge: 60 },
)

/* An unreachable Bot API. The URL with the token comes from the environment: the code lines around a frame
   themselves get into the event and the log. */
const callBot: Record<string, () => Promise<unknown>> = {
  fetch: () => fetch(process.env.BOT_URL!),
  ofetch: () => $fetch(process.env.BOT_URL!, { retry: 0 }),
}
const botScenarios = Object.entries(callBot).flatMap(([client, call]) => [
  [`${client}-logged`, () => call().catch((error) => logger.warn('bot is down', error))],
  [`${client}-field`, () => call().catch((error) => logger.warn('bot is down', { error }))],
  [`${client}-thrown`, call],
])

const scenarios: Record<string, () => unknown> = {
  ...Object.fromEntries(botScenarios),
  boom() {
    throw new TypeError('boom')
  },
  refuse() {
    throw createError({ statusCode: 403, message: 'refused' })
  },
  'refuse-h3'() {
    throw new HTTPError({ status: 409, message: 'refused by h3' })
  },
  'refuse-cached': refuseCached,
  outage() {
    throw createError({ statusCode: 503, message: 'expected outage', data: { code: 'EXPECTED_OUTAGE' } })
  },
  gateway() {
    const cause = new RangeError('storage is down')
    throw createError({ statusCode: 502, message: 'gateway failed', data: { code: 'STORAGE' }, cause })
  },
  upstream: callUpstream,
  'upstream-cached': callUpstreamCached,
  async 'upstream-logged'() {
    await callUpstream().catch((error) => logger.error('upstream failed', error))
  },
  async 'upstream-rethrown'() {
    await callUpstream().catch((error) => {
      logger.error('upstream failed', error)
      throw error
    })
  },
  'thrown-text'() {
    throw 'thrown text'
  },
  'thrown-nothing'() {
    throw undefined
  },
  repeated() {
    for (let index = 0; index < 3; index++) console.error(new Error('same'))
  },
  async enoent() {
    await readFile('/definitely/missing.txt')
  },
  rejection() {
    void Promise.reject(new RangeError('detached'))
  },
  'rejection-text'() {
    void Promise.reject('detached text')
  },
  log() {
    logger.info('step', { id: 7 })
    logger.warn('queue is slow', { error: 'timeout 5s', queue: 'mail' })
  },
  console() {
    console.error('raw line', 42)
  },
  library() {
    console.error('# SERVER_ERROR: ', Object.assign(new Error('вход не удался'), { password: 'LIBRARY-SECRET' }))
    console.error('шаг %d из %s', 2, '3')
    console.error('таблица\nстрока', { id: 7, deep: { list: [1, 2] } })
  },
}

export default defineHandler(async (event) => {
  await scenarios[getRouterParam(event, 'scenario')!]!()
  return { ok: true }
})
