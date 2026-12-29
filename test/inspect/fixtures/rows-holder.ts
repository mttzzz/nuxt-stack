/* An inspection caught in the middle of a change: says `standing` and waits to be killed. */

import postgres from 'postgres'

import { createRows } from '../../../src/test/inspect/live/rows.ts'
import { sessionAddress } from '../../../src/test/stack/database.ts'

const [url = '', address = '', word = ''] = process.argv.slice(2)
/* As the proof connects: the address of the stand, past its pooler. */
const rows = createRows(postgres(await sessionAddress(url), { max: 5, onnotice: () => {} }))
const table = { word, address }
await rows.inTurn(async () => {
  const { rows: found } = await rows.find(table, new Set(['one']))
  await rows.show(found[0]!, new Set(['one']), () => {
    console.log('standing')
    return new Promise<boolean>(() => {})
  })
})
