import { defineSessionPlugin } from '@mttzzz/nuxt-stack/access/server'

import { client } from '../utils/db'

const cookieOf = (cookie: string, name: string): string | undefined =>
  new RegExp(`(?:^|; )${name}=([\\w-]+)`, 'u').exec(cookie)?.[1]

/* A sign-in as a real one reads it: the token of the cookie is looked up in the database. `visit` says who came in as that person, `renew`
   makes the read answer with a new cookie. */
export default defineSessionPlugin({
  async read(headers) {
    const cookie = headers.get('cookie') ?? ''
    const token = cookieOf(cookie, 'user')
    const [row] = token ? await client`select person from sessions where token = ${token}` : []
    const response = row
      ? {
          user: { id: String(row.person), permissions: row.person === 'boss' ? ['admin'] : [] },
          session: { id: 's1', token: token!, impersonatedBy: cookieOf(cookie, 'visit') ?? null },
        }
      : null
    const renewed = cookieOf(cookie, 'renew') === undefined ? undefined : { 'set-cookie': 'renewed=1; Path=/' }
    return { headers: new Headers(renewed), response }
  },
})
