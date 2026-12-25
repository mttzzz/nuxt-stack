import { defineSessionPlugin } from '@mttzzz/nuxt-stack/access/server'

/* The cookie `user` says who has come. */
export default defineSessionPlugin({
  async read(headers) {
    const id = /(?:^|; )user=(?<id>\w+)/u.exec(headers.get('cookie') ?? '')?.groups?.id
    const response = id === undefined ? null : { user: { id, permissions: [] }, session: { id: 's1', token: 't1' } }
    return { headers: new Headers(), response }
  },
})
