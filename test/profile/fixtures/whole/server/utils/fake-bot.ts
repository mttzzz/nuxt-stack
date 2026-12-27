/* The tests' own Bot API in place of Telegram, put there as this module loads, before any plugin runs: no request of this fixture may
   leave the machine. */

const TELEGRAM = 'https://api.telegram.org'
const fake = process.env.FAKE_BOT_API
const real = globalThis.fetch

globalThis.fetch = Object.assign(
  (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    if (typeof input !== 'string' || !input.startsWith(TELEGRAM)) return real(input, init)
    if (!fake) return Promise.reject(new Error('FAKE_BOT_API is not set'))
    return real(fake + input.slice(TELEGRAM.length), init)
  },
  { preconnect: real.preconnect },
)
