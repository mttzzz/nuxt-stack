/* WHO HEARS OF A CHANGE in the messages: the author, and those who answer. */

import { type Tables, watch, watchPart } from '../realtime/changes/tables.ts'
import type { Circle } from '../realtime/protocol.ts'
import { files, messages, replies, seen } from './schema.ts'
import { LIVE } from './types.ts'

/** Joined by whoever `answers` allows. */
export const TEAM: Circle = 'group/nuxt-stack.voice'

/* Without ids: a chat is one read, and so is a page of the inbox. What is named noise is seen by nobody. */
const message = watch(messages, ['person'], ({ person }) => [`user/${person}`, TEAM], {
  noise: ['printedAt', 'signal', 'transcriptSignal'],
})

export const tables: Tables = {
  [LIVE.messages]: message,
  [`${LIVE.messages}-replies`]: watchPart(replies, 'messageId', message, {
    word: LIVE.messages,
    noise: ['author', 'toldAt', 'tellTries'],
  }),
  [`${LIVE.messages}-files`]: watchPart(files, 'messageId', message, { word: LIVE.messages }),
  [LIVE.seen]: watch(seen, ['person'], ({ person }) => [`user/${person}`]),
}
