import { defineHandler, readBody } from 'nitro/h3'

/** A payment takes its time. */
export default defineHandler(async (event) => {
  const body = await readBody<{ name?: string; about?: string }>(event)
  if (body?.name === 'Платёж' || body?.about === 'долго') await new Promise((resolve) => setTimeout(resolve, 3000))
  return { saved: true }
})
