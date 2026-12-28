import { defineHandler } from 'nitro/h3'

let running = 0
let peak = 0
let asked = 0

/* A read of a page that takes a while; `?look` tells how many of them ran at once and how many ran at all. */
export default defineHandler(async (event) => {
  if (event.url.searchParams.has('look')) {
    const seen = { peak, asked }
    peak = 0
    asked = 0
    return seen
  }
  asked += 1
  running += 1
  peak = Math.max(peak, running)
  await Bun.sleep(100)
  running -= 1
  return { ok: true }
})
