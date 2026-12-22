import { defineGracefulShutdown } from '@mttzzz/nuxt-stack/server/shutdown'

const { plugin } = defineGracefulShutdown({
  requestsTimeoutMs: 8_000,
  close: [{ name: 'pool', timeoutMs: 1_000, close: async () => process.stdout.write('pool closed\n') }],
})

export default plugin
