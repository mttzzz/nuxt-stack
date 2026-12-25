import { defineHandler, getQuery } from 'nitro/h3'

import { live } from '../utils/live.ts'
import { fixtureState } from '../utils/session.ts'

/* Everything the test needs to do on the server. */
export default defineHandler((event) => {
  const { action, user = '', channel = `user:${user}`, text = '', code } = getQuery<Record<string, string>>(event)
  if (action === 'send') live.send(channel, text)
  if (action === 'close') live.close(channel, { code: Number(code) })
  if (action === 'refuse') fixtureState.refused.add(user)
  if (action === 'allow') fixtureState.refused.delete(user)
  return { size: live.size(), reads: fixtureState.reads }
})
