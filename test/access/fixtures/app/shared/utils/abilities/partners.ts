import { defineAbility } from '@mttzzz/nuxt-stack/access'

export const editPartner = defineAbility(
  (user, partnerId: string) => user.partnerId === partnerId,
  'Это не ваш партнёр',
)
export const brokenAbility = defineAbility(() => {
  throw new RangeError('способность упала')
})
