import { conflictAppError, createAppError, forbiddenAppError, staleRecordError } from '@mttzzz/nuxt-stack/errors/server'
import { codeLetter } from '@mttzzz/nuxt-stack/mail/code-letter'
import { createUploads } from '@mttzzz/nuxt-stack/uploads'
import { fileRule } from '@mttzzz/nuxt-stack/uploads/rules'
import { defineHandler, getQuery, HTTPError } from 'nitro/h3'

const brand = { name: 'my-app', url: 'https://my-app.example.com', colors: ['#fff', '#eee'] } as const

/* A file is refused by its rule before the database or the storage is asked. */
const nothing = {} as never
const uploads = createUploads({
  db: nothing,
  storage: nothing,
  purposes: { photo: { rule: fileRule({ maxMb: 1, formats: ['PNG', 'PDF'] }), folder: () => 'photos' } },
})
const me = { context: { user: { id: 'u1' } } }

const REFUSALS: Record<string, () => unknown> = {
  /* Of the package: by the code, and a common code by the text. */
  stale: staleRecordError,
  forbidden: () => forbiddenAppError(),
  /* Of the project: marked, in its own words and in whatever language. */
  own: () => conflictAppError('Der Name ist vergeben'),
  /* Of the project, under a code of ours. */
  borrowed: () => createAppError({ statusCode: 409, message: 'Reload the route sheet', code: 'STALE_RECORD' }),
  search: () => createAppError({ statusCode: 400, message: 'Pick a depot first', code: 'INVALID_QUERY' }),
  file: () => createAppError({ statusCode: 422, message: 'Scan the page again', code: 'UPLOAD_DAMAGED' }),
  coded: () => createAppError({ statusCode: 409, message: 'Truck 7 is taken', code: 'TRUCK_TAKEN' }),
  /* Technical: nobody has marked them. */
  unmarked: () => new HTTPError({ status: 409, message: 'relation "orders" does not exist' }),
  russian: () => new HTTPError({ status: 409, message: 'Ошибка драйвера' }),
}

export default defineHandler((event) => {
  const { what = '', language } = getQuery(event)
  /* What the package itself refuses. */
  if (what === 'ticket') {
    return uploads.issue(me, 'photo', { target: 't', file: { name: 'c.txt', size: 1, type: 'text/plain' } })
  }
  if (what === 'letter') return codeLetter({ code: '012340', brand, language })
  throw REFUSALS[what]?.() ?? new Error('unknown')
})
