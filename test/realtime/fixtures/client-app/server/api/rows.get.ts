import { defineAuthenticatedEventHandler } from '@mttzzz/nuxt-stack/access/server'

import { stand } from '../utils/stand'

export default defineAuthenticatedEventHandler(({ context }) => ({ whose: context.user.id, rows: stand.rows }))
