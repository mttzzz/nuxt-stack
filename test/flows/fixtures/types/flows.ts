/* Типы на стороне проекта (test/flows/types.test.ts): всё без `@ts-expect-error` обязано собраться, под каждым — ошибка. */
import { drizzle } from 'drizzle-orm/postgres-js'

import { createFlows, done, type FlowList, refused, skipped } from '../../../../src/flows/index.ts'
import { flowsSchema } from '../../../../src/flows/migrate.ts'
import { migrate } from '../../../../src/migrate/index.ts'

const flowList = {
  'bank.statement': { title: 'Выписка банка', kind: 'schedule', everySeconds: 300 },
  'shop.orders': { title: 'Заказы из магазина', kind: 'people' },
  'geo.country': { title: 'Страна по адресу', kind: 'rare' },
} as const satisfies FlowList

// @ts-expect-error обмену по расписанию нужен ритм
export const noRhythm = { a: { title: 'А', kind: 'schedule' } } as const satisfies FlowList
// @ts-expect-error у потока от людей ритма нет
export const extraRhythm = { a: { title: 'А', kind: 'people', everySeconds: 60 } } as const satisfies FlowList
// @ts-expect-error и у редкого тоже
export const rareRhythm = { a: { title: 'А', kind: 'rare', everySeconds: 60 } } as const satisfies FlowList
// @ts-expect-error такого вида нет
export const noSuchKind = { a: { title: 'А', kind: 'daily' } } as const satisfies FlowList

export const install = () => migrate({ steps: [flowsSchema({ flows: flowList, appRole: 'my_app' })] })

export const flows = createFlows({ db: drizzle.mock(), flows: flowList })

interface Row {
  id: number
}
declare const rows: Row[]
declare const token: string | undefined
declare const save: (rows: Row[]) => Promise<void>

/* Работа, которая кончается только успехом, отдаёт своё значение, а не «или ничего». */
export const always: Promise<Row[]> = flows.run('bank.statement', async () => done(rows.length, rows))
export const nothing: Promise<undefined> = flows.run('bank.statement', async () => done(rows.length))

const read = async () => {
  if (token === undefined) return skipped('нет токена')
  if (rows.length > 1000) return refused('выписка обрезана')
  await save(rows)
  return done(rows.length, rows)
}
export const maybe: Promise<Row[] | undefined> = flows.run('bank.statement', read)
// @ts-expect-error обмен мог и не состояться
export const surely: Promise<Row[]> = flows.run('bank.statement', read)
// @ts-expect-error значение — то, что отдала работа, а не any
export const other: Promise<string | undefined> = flows.run('bank.statement', read)

// @ts-expect-error исход не назван
export const forgotten = flows.run('bank.statement', async () => {
  await save(rows)
})
// @ts-expect-error исход назван не на каждом пути
export const halfway = flows.run('bank.statement', async () => {
  if (token !== undefined) return done(rows.length)
})
// @ts-expect-error строки — ещё не исход
export const bare = flows.run('bank.statement', async () => rows)
// @ts-expect-error такого потока в списке нет
export const typo = flows.run('bank.statment', async () => done(1))

export const recorded = flows.record('shop.orders', done(rows.length))
// @ts-expect-error и здесь имя — из списка
export const recordedTypo = flows.record('shop.order', done(1))
// @ts-expect-error число — ещё не исход
export const recordedNumber = flows.record('shop.orders', rows.length)
// @ts-expect-error сколько пришло, обязан сказать код
export const uncounted = done()
// @ts-expect-error отказ без причины
export const unexplained = refused()
// @ts-expect-error причина — текст, а не то, что пришло
export const dumped = skipped({ status: 403 })
