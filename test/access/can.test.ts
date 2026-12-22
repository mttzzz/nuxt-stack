import { afterAll, beforeEach, describe, expect, test } from 'bun:test'

import { captureConsoleIntegration } from '@sentry/bun'
import { computed, h, shallowRef } from 'vue'
import { renderToString } from 'vue/server-renderer'

import { can, provideAccess, type SessionStore } from '../../src/access/client/index.ts'
import { anyPermission, defineAbility, permission } from '../../src/access/index.ts'
import { Can, Cannot } from '../../src/access/runtime/components.ts'
import { startSdk, titlesOf } from '../sentry/helpers/sdk.ts'

/* Права во вкладке: `can` и компоненты поверх стора сессии. Живую страницу проверяет app.test.ts. */

const sentry = startSdk({ integrations: [captureConsoleIntegration({ levels: ['warn', 'error'] })] })
afterAll(() => sentry.stop())

const viewUsers = permission('viewUsers')
const viewPeople = anyPermission('viewUsers', 'editUsers')
const ownPartner = defineAbility((user, partnerId: string) => user.id === partnerId)
const session = shallowRef<SessionStore>()

function signIn(user: object | null): void {
  session.value = {
    data: user && { user, session: { token: 't1' } },
    error: null,
    isPending: false,
    isRefetching: false,
    refetch: () => Promise.resolve(),
  }
}

beforeEach(() => {
  signIn({ id: 'u1', permissions: ['viewUsers'] })
  provideAccess({
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- signIn выше заполнил ссылку */
    session: session as typeof session & { value: SessionStore },
    abilities: { users: { viewUsers, viewPeople }, partners: { ownPartner } },
  })
})

describe('can', () => {
  test('способностью и её именем, с аргументами', () => {
    expect([can(viewUsers), can('viewUsers'), can('viewPeople')]).toEqual([true, true, true])
    expect([can(ownPartner, 'u1'), can(ownPartner, 'u2')]).toEqual([true, false])
    expect([can('ownPartner', 'u1'), can('ownPartner', 'u2')]).toEqual([true, false])
  })

  test('меняется вместе с пользователем', () => {
    const allowed = computed(() => can(viewUsers))
    const seen = [allowed.value]
    for (const user of [null, { id: 'u2', permissions: ['viewUsers'] }, { id: 'u2', permissions: [] }]) {
      signIn(user)
      seen.push(allowed.value)
    }
    expect(seen).toEqual([true, false, true, false])
  })

  test('удалённый пользователь (сессия есть, а id нет) — как гость, даже для способности «всем»', () => {
    signIn({ permissions: ['viewUsers'] })
    expect([can(viewUsers), can(defineAbility(() => true))]).toEqual([false, false])
  })

  test('упавшая способность — «нельзя» и один отчёт, сколько бы раз её ни проверяли', async () => {
    const broken = defineAbility(() => {
      throw new RangeError('способность упала')
    })
    expect([can(broken), can(broken), can(viewUsers)]).toEqual([false, false, true])
    expect(titlesOf(await sentry.take())).toEqual(['RangeError: способность упала'])
  })

  test('неизвестное имя — «нельзя» и отчёт', async () => {
    expect([can('viewUzers'), can('viewUzers')]).toEqual([false, false])
    expect(titlesOf(await sentry.take())).toEqual(['Error: [nuxt-stack] способности «viewUzers» в списке проекта нет'])
  })
})

test('право с чужим ключом не даёт приложению подняться', () => {
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- signIn выше заполнил ссылку */
  const options = { session: session as typeof session & { value: SessionStore } }
  expect(() => {
    provideAccess({ ...options, abilities: { users: { viewAllUsers: viewUsers } } })
  }).toThrow('users.viewAllUsers')
})

async function shown(ability: typeof viewUsers | string): Promise<string> {
  const html = await renderToString(
    h('p', [
      h(Can, { ability }, { default: () => 'можно' }),
      h(Cannot, { ability }, { default: () => 'нельзя' }),
      h(Can, { ability }),
    ]),
  )
  return html.replaceAll(/<[^>]*>/gu, '')
}

test('<Can> и <Cannot> показывают ровно одно из двух — и до ответа о сессии тоже', async () => {
  expect([await shown(viewUsers), await shown('viewUsers')]).toEqual(['можно', 'можно'])
  signIn({ id: 'u2', permissions: [] })
  expect(await shown(viewUsers)).toBe('нельзя')
  signIn(null)
  expect(await shown(viewUsers)).toBe('нельзя')
})
