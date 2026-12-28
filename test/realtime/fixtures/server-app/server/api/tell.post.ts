import { defineHandler, readBody } from 'nitro/h3'

import realtime from '../realtime'

/* What a write of the portal would do after its commit; `isLoose`: nobody waits for it. */
export default defineHandler(async (event) => {
  const { args, isLoose } = (await readBody<{ args: Parameters<typeof realtime.tell>; isLoose?: boolean }>(event))!
  const startedAt = performance.now()
  const told = realtime.tell(...args)
  if (!isLoose) await told
  return { ms: performance.now() - startedAt }
})
