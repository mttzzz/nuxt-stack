import { defineTables, watch, watchOf } from '@mttzzz/nuxt-stack/realtime/changes'

import {
  claims,
  comments,
  drafts,
  looks,
  members,
  partners,
  payments,
  people,
  remarks,
  seats,
  shifts,
  tasks,
  teams,
  visits,
} from './utils/schema'

const visit = watch(visits, ['id', 'office'], ({ office }) => [`group/office-${office}`])

export const tables = defineTables({
  people: watch(people, ['id'], () => ['group/staff']),
  /* Who answers for a claim hears of it, and the staff. */
  claims: watch(claims, ['id', 'managerId'], ({ id, managerId }) => [
    'group/staff',
    `user/${managerId}`,
    `item/claims/${String(id)}`,
  ]),
  /* Nobody is in the circle of a partner. */
  partners: watch(partners, ['id'], ({ id }) => [`group/partner-${String(id)}`]),
  /* Without its own key: a message does not say which of them. */
  comments: watch(comments, ['claimId'], ({ claimId }) => ['group/staff', `item/claims/${String(claimId)}`]),
  payments: watch(payments, ['id'], () => ['group/staff']),
  tasks: watch(tasks, ['id', 'person'], ({ person }) => [`user/${person}`]),
  teams: watch(teams, ['person'], ({ person }) => [`user/${person}`]),
  /* Rights. Nobody is in the circle of the first; of the second the project itself says that it has changed, see `realtime.ts`. */
  members: watch(members, ['person'], () => ['group/board']),
  seats: watch(seats, ['person'], () => ['group/board']),
  drafts: watch(drafts, ['id'], () => ['group/staff']),
  visits: visit,
  /* Of which office it is only the visit says. */
  remarks: watchOf(remarks, 'visitId', visit),
  shifts: watch(shifts, ['id'], () => ['group/office-north'], { days: 'day' }),
  looks: watch(looks, ['id'], () => ['group/office-north']),
  auditLog: 'nobody looks at it live',
})
