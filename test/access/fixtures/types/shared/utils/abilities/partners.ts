import { defineAbility } from '@mttzzz/nuxt-stack/access'

const isAdminOf = (links: { partnerId: string }[], partnerId: string): boolean =>
  links.some((link) => link.partnerId === partnerId)

/* An ability that looks at permissions: its type must not become circular by referring to itself. */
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

// @ts-expect-error -- the check is synchronous: a promise would mean «allowed» for everyone
export const viewLater = defineAbility(async (user) => user.id === 'a')
