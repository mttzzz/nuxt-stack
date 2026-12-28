import { defineHandler } from 'nitro/h3'

import { sessionOf } from '../../utils/stand'

export default defineHandler((event) => sessionOf(event.req.headers) ?? { user: null, session: null })
