import type { AbilityKey } from '@mttzzz/nuxt-stack/access'

export interface SessionUser {
  id: string
  name: string
  permissions: AbilityKey[]
  adminFor: { partnerId: string }[]
}
