import { defineProtectedEventHandler } from '@mttzzz/nuxt-stack/access/server'

import { viewReports } from '~~/shared/utils/abilities/reports'

export default defineProtectedEventHandler(viewReports, ({ context }) => ({ viewer: context.user.name }))
