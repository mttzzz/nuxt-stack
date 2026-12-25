import { describe, expect, test } from 'bun:test'

import {
  allows,
  anyPermission,
  defineAbility,
  permission,
  permissionCatalog,
  sessionProblem,
  unavailableKind,
} from '../../src/access/index.ts'

const viewUsers = permission('viewUsers')
const editUsers = permission('editUsers')
const viewPeople = anyPermission('viewUsers', 'editUsers')
const ownPartner = defineAbility((user, partnerId: string) => user.id === partnerId, 'Это не ваш партнёр')

const viewer = { id: 'u1', permissions: ['viewUsers'] }
const nobody = { id: 'u2', permissions: [] }

describe('allows', () => {
  test('право — только у того, кому оно выдано', () => {
    expect([viewer, nobody].map((user) => allows(viewUsers, user))).toEqual([true, false])
    expect(allows(editUsers, viewer)).toBe(false)
  })

  test('любое из прав', () => {
    const editor = { id: 'u3', permissions: ['editUsers'] }
    expect([viewer, editor, nobody].map((user) => allows(viewPeople, user))).toEqual([true, true, false])
  })

  test('проверка с аргументом получает его после пользователя', () => {
    expect([allows(ownPartner, viewer, 'u1'), allows(ownPartner, viewer, 'u2')]).toEqual([true, false])
  })

  test.each([null, undefined])('без пользователя — нельзя, что бы ни отвечала способность: %p', (user) => {
    expect(
      allows(
        defineAbility(() => true),
        user,
      ),
    ).toBe(false)
  })

  test.each<[string, any]>([
    ['обещание', Promise.resolve(false)],
    ['ответ-объект с отказом', { authorized: false }],
    ['непустая строка', 'нет'],
    ['ничего', undefined],
  ])('способность из нетипизированного кода ответила не true (%s) — нельзя', (_name, answer) => {
    expect(
      allows(
        defineAbility(() => answer),
        viewer,
      ),
    ).toBe(false)
  })

  test.each([viewUsers, viewPeople])('пользователь без массива прав — поломка, а не отказ', (ability) => {
    /* This is what a session with partly read permissions looks like: a silent "not allowed" would close the app to everyone. */
    const broken = JSON.parse('{ "id": "u1" }')
    expect(() => allows(ability, broken)).toThrow('нет массива permissions')
  })
})

describe('permissionCatalog', () => {
  const users = { viewUsers, editUsers, viewPeople, PAGE_SIZE: 50, label: (key: string) => key }
  const partners = { ownPartner, viewPartners: permission('viewPartners') }

  test('права с доменом; составные способности, проверки с аргументом и чужие экспорты — не права', () => {
    expect(permissionCatalog({ users, 'partner-links': partners })).toEqual([
      { domain: 'users', key: 'viewUsers' },
      { domain: 'users', key: 'editUsers' },
      { domain: 'partner-links', key: 'viewPartners' },
    ])
  })

  test('ключ права не совпал с именем экспорта — ошибка: выданное право ничего бы не открыло', () => {
    expect(() => permissionCatalog({ users: { viewAllUsers: viewUsers } })).toThrow('users.viewAllUsers')
  })

  test('одно имя в двух модулях — ошибка: какая проверка сработает, решал бы порядок', () => {
    const other = { viewPeople: defineAbility(() => true) }
    expect(() => permissionCatalog({ users, other })).toThrow('способность viewPeople есть и в «users», и в «other»')
  })
})

describe('sessionProblem', () => {
  test.each([
    ['сессии нет', 401, { statusCode: 401, data: { code: 'UNAUTHORIZED' } }, 'ended'],
    ['сессию не прочитать', 503, { statusCode: 503, data: { code: 'SESSION_UNAVAILABLE' } }, 'unavailable'],
    ['чужой 401', 401, { statusCode: 401, message: 'bad token' }, undefined],
    ['нет права', 403, { statusCode: 403, data: { code: 'FORBIDDEN' } }, undefined],
    ['ответ шлюза', 503, 'upstream connect error', undefined],
    ['другой сбой приложения', 503, { statusCode: 503, data: { code: 'QUEUE_DOWN' } }, undefined],
    ['код без своего статуса', 200, { data: { code: 'UNAUTHORIZED' } }, undefined],
    ['ответа не было', undefined, undefined, undefined],
    ['data — null', 401, { data: null }, undefined],
  ] as const)('%s', (_name, status, body, problem) => {
    expect(sessionProblem(status, body)).toBe(problem)
  })
})

describe('unavailableKind', () => {
  test.each([
    ['приложение не прочитало сессию', 503, { statusCode: 503, data: { code: 'SESSION_UNAVAILABLE' } }, 'session'],
    ['у приложения другой сбой', 503, { statusCode: 503, data: { code: 'QUEUE_DOWN' } }, undefined],
    ['другой сбой, конверт h3 без statusCode', 503, { status: 503, message: 'очередь недоступна' }, undefined],
    ['шлюз: HTML', 503, '<html><body>503 Service Temporarily Unavailable</body></html>', 'gateway'],
    ['шлюз: текст', 503, 'no healthy upstream', 'gateway'],
    ['шлюз: чужой JSON', 503, { status: 'error', statusCode: 'overloaded' }, 'gateway'],
    ['шлюз: тела нет', 503, undefined, 'gateway'],
    ['шлюз: вместо тела null', 503, null, 'gateway'],
    ['другой статус шлюза', 502, 'Bad Gateway', undefined],
    ['сессии нет', 401, { statusCode: 401, data: { code: 'UNAUTHORIZED' } }, undefined],
    ['ответа не было', undefined, undefined, undefined],
  ] as const)('%s', (_name, status, body, kind) => {
    expect(unavailableKind(status, body)).toBe(kind)
  })
})
