import { defineAbility } from '@mttzzz/nuxt-stack/access'

export const reports = {
  viewReports: defineAbility(() => false),
  viewSalaries: defineAbility(() => false, 'Ask Ann for access'),
}
