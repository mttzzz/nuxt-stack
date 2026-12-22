import { defineProtectedEventHandler } from '@mttzzz/nuxt-stack/access/server'

import { brokenAbility } from '~~/shared/utils/abilities/partners'

export default defineProtectedEventHandler(brokenAbility, () => 'открыто')
