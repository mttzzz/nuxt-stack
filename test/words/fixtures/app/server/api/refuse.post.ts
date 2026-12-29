import { conflictAppError, createAppError, forbiddenAppError, staleRecordError } from '@mttzzz/nuxt-stack/errors/server'
import { codeLetter } from '@mttzzz/nuxt-stack/mail/code-letter'
import { defineHandler, getQuery, HTTPError } from 'nitro/h3'

const brand = { name: 'my-app', url: 'https://my-app.example.com', colors: ['#fff', '#eee'] } as const

const REFUSALS: Record<string, () => unknown> = {
  /* Of the package: by the code, and a common code by the text. */
  stale: staleRecordError,
  forbidden: () => forbiddenAppError(),
  /* Of the project: marked, in its own words and in whatever language. */
  own: () => conflictAppError('Der Name ist vergeben'),
  /* Of the project, under a code of ours. */
  borrowed: () => createAppError({ statusCode: 409, message: 'Reload the route sheet', code: 'STALE_RECORD' }),
  damaged: () =>
    createAppError({
      statusCode: 422,
      message: 'the server says it in the default language',
      code: 'UPLOAD_DAMAGED',
      details: { name: 'a.pdf', formats: ['PNG', 'PDF'] },
    }),
  coded: () => createAppError({ statusCode: 409, message: 'Truck 7 is taken', code: 'TRUCK_TAKEN' }),
  /* Technical: nobody has marked them. */
  unmarked: () => new HTTPError({ status: 409, message: 'relation "orders" does not exist' }),
  russian: () => new HTTPError({ status: 409, message: 'Ошибка драйвера' }),
}

export default defineHandler((event) => {
  const { what = '', language } = getQuery(event)
  if (what === 'letter') return codeLetter({ code: '012340', brand, language })
  throw REFUSALS[what]?.() ?? new Error('unknown')
})
