import { defineReadiness } from '@mttzzz/nuxt-stack/server/readiness'
import { defineHandler, HTTPError } from 'nitro/h3'

/* `READY_FILE`: the pod is not ready until the file is there; `NO_READINESS`: a portal without the route. */
const ready = defineReadiness({
  gate: () => (process.env.READY_FILE ? Bun.file(process.env.READY_FILE).exists() : 'off'),
})

export default defineHandler((event) => {
  if (process.env.NO_READINESS) throw new HTTPError({ status: 404 })
  return ready(event)
})
