import type { AbilityKey } from '@mttzzz/nuxt-stack/access'

export interface SessionUser {
  id: string
  name: string
  email: string
  banned: boolean
  permissions: AbilityKey[]
  partnerId: string | null
}
