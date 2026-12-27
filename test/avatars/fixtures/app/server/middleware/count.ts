import { defineHandler } from 'nitro/h3'

import { counted } from '../utils/db'

export default defineHandler((event) => {
  if (event.url.pathname.startsWith('/api/avatars/') && event.req.method === 'GET') counted.pictures += 1
})
