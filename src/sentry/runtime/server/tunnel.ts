import { isEnabled } from '@sentry/bun'
import { defineHandler, getRequestIP, type RequestEvent, setResponseStatus } from 'nuxt/server'

import { tunnelIngestUrl } from '#nuxt-stack/sentry/config'

import { isReaderRegistered, requestSession } from '../../../access/server/session.ts'
import { withUser } from '../utils/envelope.ts'
import { requestUser } from '../utils/request-user.ts'

/* Адрес открыт всем, а тело ложится в память целиком: потолок Bun — 128 МБ, и несколько таких запросов уронили бы под. Событие Sentry
   принимает до 1 МиБ. */
const MAX_ENVELOPE_BYTES = 4 * 1024 * 1024

/* Обёртки `/access` на туннеле нет, поэтому сессию он читает сам. В проекте без `/access` пользователя кладёт в контекст хук проекта. */
async function senderOf(event: RequestEvent): Promise<unknown> {
  if (!isReaderRegistered()) return event.context.user
  const state = await requestSession(event)
  return state.status === 'user' ? state.user : undefined
}

/* Туннель браузерных событий: прямые запросы к Sentry режут блокировщики. Адрес приёма вшит в сборку, поэтому переслать что-то на чужой
   адрес через него нельзя. Пользователя и IP вписывает сервер: Sentry видит адрес пода, а браузер о пользователе не сообщает. */
export default defineHandler(async (event) => {
  /* Тестовый стенд — такая же прод-сборка, и браузер в нём тоже шлёт события. */
  if (!isEnabled()) {
    setResponseStatus(event, 204)
    return null
  }
  /* Решает объявленная длина, до чтения тела. Нет её — тоже отказ: `sendBeacon` и `fetch` со строкой объявляют её всегда. */
  const length = Number(event.req.headers.get('content-length') ?? Number.NaN)
  if (!(length <= MAX_ENVELOPE_BYTES)) {
    setResponseStatus(event, 413)
    return { error: 'Envelope too large' }
  }
  const envelope = Buffer.from(await event.req.arrayBuffer())
  if (envelope.length === 0) {
    setResponseStatus(event, 400)
    return { error: 'Empty request body' }
  }

  const ip = getRequestIP(event, { xForwardedFor: true })
  const user = { ...requestUser(await senderOf(event)), ...(ip && { ip_address: ip }) }
  try {
    const { status } = await fetch(tunnelIngestUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-sentry-envelope' },
      body: withUser(envelope, user),
    })
    return { status }
  } catch {
    /* Sentry недоступен — не забота пользователя: SDK ответа туннеля не читает. */
    return { status: 502 }
  }
})
