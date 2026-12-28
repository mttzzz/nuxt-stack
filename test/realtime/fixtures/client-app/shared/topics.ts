import type { Changed, Told } from '@mttzzz/nuxt-stack/realtime/client'

export interface Topics {
  shifts: Changed<{ group: string }>
  notice: Told<{ id: number; unread?: number }>
  bell: Told<{ id: number }>
}
