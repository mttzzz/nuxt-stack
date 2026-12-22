import { createError, defineNuxtRouteMiddleware, navigateTo } from 'nuxt/app'

import { deniedRedirect } from '#nuxt-stack/access/config'

import { can } from '../client/can.ts'
import { fatalError } from '../client/fatal-error.ts'
import { abilityNamed } from '../client/store.ts'
import { waitForSession } from '../client/wait-for-session.ts'

/* ГЕЙТ СТРАНИЦ по `definePageMeta({ ability })`. Стоит последним из глобальных middleware — после проверки входа проекта. Открытая всем
   (`access: 'public'`) страница права требовать не может. */

/* Переходы, которые гейт уже увёл: нельзя и там — второй раз не уводит, иначе получился бы круг. Ключ — начало цепочки перенаправлений:
   оно у всех её звеньев общее, даже если часть из них сделал проект. */
const redirected = new WeakSet<object>()

interface Requirement {
  name: string
  params: readonly string[]
}

const requirementOf = (ability: string | Requirement): Requirement =>
  typeof ability === 'string' ? { name: ability, params: [] } : ability

export default defineNuxtRouteMiddleware(async (to) => {
  /* На сервере гейта нет: сессию знает браузер, и при гидратации Nuxt прогоняет middleware там ещё раз. */
  if (import.meta.server || to.meta.ability === undefined) return
  if (to.meta.access === 'public') {
    throw fatalError(500, `[nuxt-stack] у страницы ${to.path} и access: 'public', и ability — оставьте одно`)
  }
  const { name, params } = requirementOf(to.meta.ability)
  const ability = abilityNamed(name)
  const routeParams = new Map<string, unknown>(Object.entries(to.params))
  const args = params.map((param) => {
    const value = routeParams.get(param)
    /* Параметра нет, он пустой или составной (`[...path]`): способность с необязательным аргументом ответила бы без него на другой вопрос. */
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
  throw createError({ statusCode: 403, message: ability.message, data: { code: 'FORBIDDEN' }, fatal: true })
})
