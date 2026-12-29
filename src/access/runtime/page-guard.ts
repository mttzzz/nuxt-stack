import { createError, defineNuxtRouteMiddleware, navigateTo } from 'nuxt/app'

import { deniedRedirect } from '#nuxt-stack/access/config'

import { nowSaid } from '../../words/index.ts'
import { can } from '../client/can.ts'
import { fatalError } from '../client/fatal-error.ts'
import { abilityNamed } from '../client/store.ts'
import { waitForSession } from '../client/wait-for-session.ts'

/* PAGE GATE by `definePageMeta({ ability })`. Runs last of the global middleware, after the project's
   sign-in check. A page open to everyone (`access: 'public'`) cannot require a permission. */

/* Navigations the gate has already redirected: if access is denied there too, it doesn't redirect again,
   or there would be a loop. The key is the start of the redirect chain:
   all its links share it, even if the project made some of them. */
const redirected = new WeakSet<object>()

interface Requirement {
  name: string
  params: readonly string[]
}

const requirementOf = (ability: string | Requirement): Requirement =>
  typeof ability === 'string' ? { name: ability, params: [] } : ability

export default defineNuxtRouteMiddleware(async (to) => {
  /* No gate on the server: the browser knows the session, and on hydration Nuxt runs the middleware there once more. */
  if (import.meta.server || to.meta.ability === undefined) return
  if (to.meta.access === 'public') {
    throw fatalError(500, `[nuxt-stack] у страницы ${to.path} и access: 'public', и ability — оставьте одно`)
  }
  const { name, params } = requirementOf(to.meta.ability)
  const ability = abilityNamed(name)
  const routeParams = new Map<string, unknown>(Object.entries(to.params))
  const args = params.map((param) => {
    const value = routeParams.get(param)
    /* The parameter is missing, empty or composite (`[...path]`): without it an ability with an optional
       argument would answer a different question. */
    if (typeof value !== 'string' || value === '') {
      throw fatalError(500, `[nuxt-stack] у страницы ${to.path} нет параметра «${param}»`)
    }
    return value
  })

  await waitForSession({ required: true })
  if (can(ability, ...args)) return

  const origin = to.redirectedFrom ?? to
  if (deniedRedirect !== undefined && !redirected.has(origin)) {
    redirected.add(origin)
    return navigateTo(deniedRedirect)
  }
  throw createError({ statusCode: 403, message: nowSaid(ability.message), data: { code: 'FORBIDDEN' }, fatal: true })
})
