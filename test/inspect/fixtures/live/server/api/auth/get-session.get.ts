import { defineHandler } from 'nitro/h3'

import { sessionOf } from '../../utils/session'

export default defineHandler(async (event) => (await sessionOf(event.req.headers)) ?? { user: null, session: null })
