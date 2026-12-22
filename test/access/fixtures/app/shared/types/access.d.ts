import type { abilities } from '../utils/abilities'
import type { SessionUser } from './session'

declare module '@mttzzz/nuxt-stack/access' {
  interface Register {
    user: SessionUser
    abilities: typeof abilities
  }
}
