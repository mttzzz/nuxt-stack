import { defineAbility } from '@mttzzz/nuxt-stack/access'

const isAdminOf = (links: { partnerId: string }[], partnerId: string): boolean =>
  links.some((link) => link.partnerId === partnerId)

/* Способность, которая смотрит на права: её тип не должен замкнуться сам на себя. */
export const editPartner = defineAbility(
  (user, partnerId: string) => user.permissions.includes('editAnyPartner') || isAdminOf(user.adminFor, partnerId),
  'Вы не админ этого партнёра',
)
export const movePartner = defineAbility(
  (user, from: string, to: string) => isAdminOf(user.adminFor, from) && isAdminOf(user.adminFor, to),
)
export const viewPartner = defineAbility(
  (user, partnerId?: string) => partnerId === undefined || isAdminOf(user.adminFor, partnerId),
)
export const ownPartner = defineAbility((user, partner: { ownerId: string }) => partner.ownerId === user.id)

// @ts-expect-error -- проверка синхронная: обещание было бы «можно» для всех
export const viewLater = defineAbility(async (user) => user.id === 'a')
