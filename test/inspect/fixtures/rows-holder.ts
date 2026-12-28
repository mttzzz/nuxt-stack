/* An inspection caught in the middle of a change: says `standing` and waits to be killed. */

import postgres from 'postgres'

import { createRows } from '../../../src/test/inspect/live/rows.ts'

const [url = '', address = '', word = ''] = process.argv.slice(2)
const rows = createRows(postgres(url, { max: 5, onnotice: () => {} }))
const table = { word, address }
await rows.inTurn(async () => {
  const { rows: found } = await rows.find(table, new Set(['one']))
  await rows.show(found[0]!, new Set(['one']), () => {
    console.log('standing')
    return new Promise<boolean>(() => {})
  })
})
