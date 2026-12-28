import { type Tables, watch } from '../../realtime/changes/tables.ts'
import { links } from './schema.ts'
import { LIVE } from './types.ts'

/** «Старт» in Telegram, a stopped bot, a message that has arrived: the row in the person's profile says each. */
export const tables: Tables = {
  [LIVE]: watch(links, ['person'], ({ person }) => [`user/${person}`], { noise: ['triedAt'] }),
}
