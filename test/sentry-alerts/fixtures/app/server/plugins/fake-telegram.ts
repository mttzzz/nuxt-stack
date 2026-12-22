import { definePlugin } from 'nitro'

/* Отправка идёт настоящим fetch, переписан только адрес Bot API. */
export default definePlugin(() => {
  const real = globalThis.fetch
  globalThis.fetch = Object.assign(
    (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
      real(String(input).replace('https://api.telegram.org', process.env.TELEGRAM_ORIGIN ?? ''), init),
    { preconnect: real.preconnect },
  )
})
