import { defineHandler, readBody } from 'nitro/h3'

/** A payment takes its time. */
export default defineHandler(async (event) => {
  const body = await readBody<{ name?: string }>(event)
  if (body?.name === 'Платёж') await new Promise((resolve) => setTimeout(resolve, 3000))
  return { saved: true }
})
