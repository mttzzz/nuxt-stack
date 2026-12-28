/* WHO ASKS, for the reads that marks have caused: all of them in one reading where the portal can (`readMany`), else one by one. Either way
   it takes a place in the line, `./slots.ts`. */

import type { H3Event } from 'nitro/h3'

import {
  assignSession,
  canReadTogether,
  readSessionsTogether,
  rereadSession,
  type SessionState,
} from '../access/server/session.ts'
import { countRun, metered } from './meter.ts'
import { createLine } from './read/line.ts'
import { slotsOf } from './slots.ts'

const line = createLine<Headers, Map<Headers, SessionState>>({
  async run(headers) {
    const states = await metered(() => readSessionsTogether(headers), countRun('sessions'))
    return new Map(headers.map((one, index) => [one, states[index]!]))
  },
  /* Nobody waits here who holds a place himself, and no run waits for a session: no circle. */
  slotsOf: () => slotsOf(false),
})

/** The session as it is at this moment. Whoever holds a place must not wait for it here. */
export async function renewSession(event: H3Event): Promise<void> {
  const { headers } = event.req
  if (canReadTogether()) {
    assignSession(event, (await line('', headers)).get(headers)!)
    return
  }
  const slots = slotsOf(false)
  await slots.take()
  try {
    await metered(() => rereadSession(event), countRun('sessions'))
  } finally {
    slots.release()
  }
}
