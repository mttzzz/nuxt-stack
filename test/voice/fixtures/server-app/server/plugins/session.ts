import { defineSessionPlugin } from '@mttzzz/nuxt-stack/access/server'

const PERMISSIONS: Record<string, string[]> = { boss: ['answer', 'announce', 'admin'], helper: ['answer'] }

/* The cookie `user` says who has come, `visit` who came in as that person. */
export default defineSessionPlugin({
  async read(headers) {
    const cookie = headers.get('cookie') ?? ''
    const id = /(?:^|; )user=(?<id>[\w-]+)/u.exec(cookie)?.groups?.id
    const impersonatedBy = /(?:^|; )visit=(?<id>[\w-]+)/u.exec(cookie)?.groups?.id ?? null
    const response =
      id === undefined
        ? null
        : { user: { id, permissions: PERMISSIONS[id] ?? [] }, session: { id: 's1', token: 't1', impersonatedBy } }
    return { headers: new Headers(), response }
  },
})
