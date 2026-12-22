import { defineHandler } from 'nitro/h3'

import { userOf } from '../utils/session.ts'

export default defineHandler((event) => ({ user: userOf(event.req.headers) ?? null }))
