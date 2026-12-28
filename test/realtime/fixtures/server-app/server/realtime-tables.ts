import { defineTables, watch } from '@mttzzz/nuxt-stack/realtime/changes'

import { members, user } from './utils/schema'

export const tables = defineTables({
  members: watch(members, ['person', 'team'], ({ person, team }) => [`user/${person}`, `group/${team}`]),
  user: watch(user, ['id'], ({ id }) => [`user/${id}`]),
  session: 'nobody looks at it live',
  account: 'nobody looks at it live',
  verification: 'nobody looks at it live',
})
