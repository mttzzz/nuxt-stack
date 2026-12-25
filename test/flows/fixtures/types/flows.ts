/* Types on the project side (test/flows/types.test.ts): all without `@ts-expect-error` must compile; under each one is an error. */
import { drizzle } from 'drizzle-orm/postgres-js'

import { createFlows, done, type FlowList, refused, skipped } from '../../../../src/flows/index.ts'
import { flowsSchema } from '../../../../src/flows/migrate.ts'
import { migrate } from '../../../../src/migrate/index.ts'

const flowList = {
  'bank.statement': { title: 'Выписка банка', kind: 'schedule', everySeconds: 300 },
  'shop.orders': { title: 'Заказы из магазина', kind: 'people' },
  'geo.country': { title: 'Страна по адресу', kind: 'rare' },
} as const satisfies FlowList

// @ts-expect-error a scheduled exchange needs a rhythm
export const noRhythm = { a: { title: 'А', kind: 'schedule' } } as const satisfies FlowList
// @ts-expect-error a flow that comes from people has no rhythm
export const extraRhythm = { a: { title: 'А', kind: 'people', everySeconds: 60 } } as const satisfies FlowList
// @ts-expect-error neither does a rare one
export const rareRhythm = { a: { title: 'А', kind: 'rare', everySeconds: 60 } } as const satisfies FlowList
// @ts-expect-error there is no such kind
export const noSuchKind = { a: { title: 'А', kind: 'daily' } } as const satisfies FlowList

export const install = () => migrate({ steps: [flowsSchema({ flows: flowList, appRole: 'my_app' })] })

export const flows = createFlows({ db: drizzle.mock(), flows: flowList })

interface Row {
  id: number
}
declare const rows: Row[]
declare const token: string | undefined
declare const save: (rows: Row[]) => Promise<void>

/* A job that can only end in success returns its value, not "or nothing". */
export const always: Promise<Row[]> = flows.run('bank.statement', async () => done(rows.length, rows))
export const nothing: Promise<undefined> = flows.run('bank.statement', async () => done(rows.length))

const read = async () => {
  if (token === undefined) return skipped('нет токена')
  if (rows.length > 1000) return refused('выписка обрезана')
  await save(rows)
  return done(rows.length, rows)
}
export const maybe: Promise<Row[] | undefined> = flows.run('bank.statement', read)
// @ts-expect-error the exchange might not have taken place
export const surely: Promise<Row[]> = flows.run('bank.statement', read)
// @ts-expect-error the value is what the work returned, not `any`
export const other: Promise<string | undefined> = flows.run('bank.statement', read)

// @ts-expect-error the outcome is not stated
export const forgotten = flows.run('bank.statement', async () => {
  await save(rows)
})
// @ts-expect-error the outcome is not stated on every path
export const halfway = flows.run('bank.statement', async () => {
  if (token !== undefined) return done(rows.length)
})
// @ts-expect-error rows are not an outcome yet
export const bare = flows.run('bank.statement', async () => rows)
// @ts-expect-error there is no such flow in the list
export const typo = flows.run('bank.statment', async () => done(1))

export const recorded = flows.record('shop.orders', done(rows.length))
// @ts-expect-error here too the name comes from the list
export const recordedTypo = flows.record('shop.order', done(1))
// @ts-expect-error a number is not an outcome yet
export const recordedNumber = flows.record('shop.orders', rows.length)
// @ts-expect-error the code must say how many arrived
export const uncounted = done()
// @ts-expect-error a refusal without a reason
export const unexplained = refused()
// @ts-expect-error the reason is a text, not whatever arrived
export const dumped = skipped({ status: 403 })
