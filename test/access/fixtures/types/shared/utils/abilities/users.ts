import { anyPermission, permission } from '@mttzzz/nuxt-stack/access'

export const viewUsers = permission('viewUsers')
export const editAnyPartner = permission('editAnyPartner')
export const viewPeople = anyPermission('viewUsers', 'editAnyPartner')

// @ts-expect-error -- typo in the permission key
export const viewUser = permission('viewUzers')
