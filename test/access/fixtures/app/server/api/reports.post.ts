import { defineProtectedEventHandler } from '@mttzzz/nuxt-stack/access/server'
import { readBody } from 'nuxt/server'

import { viewReports } from '~~/shared/utils/abilities/reports'

import { allowed, journal } from '../utils/journal'

export default defineProtectedEventHandler(viewReports, async (event) => {
  const { title } = (await readBody<{ title: string }>(event))!
  event.waitUntil(allowed.then(() => journal.push(title)))
  return { title }
})
