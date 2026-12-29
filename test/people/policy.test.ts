import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'

import { defineHandler, H3, HTTPError } from 'nitro/h3'

import { describeFailure } from '../../src/errors/index.ts'
import { forbiddenAppError } from '../../src/errors/server.ts'
import { byPermissions, byRank, definePeoplePolicy, type PeopleAction } from '../../src/people/index.ts'
import { isDeliberateRefusal } from '../../src/sentry/runtime/utils/http-error.ts'

/* The rule without a server: who can act on whom. A real server with it is in rules.test.ts. */

const OWNER = 'owner@example.com'
const ladder = definePeoplePolicy({ outranks: byRank(['user', 'admin', 'chief']), owner: OWNER })

const person = (id: string, role: string | null, fields: object = {}) => ({
  id,
  role,
  email: `${id}@example.com`,
  ...fields,
})
const user = person('user', 'user')
const admin = person('admin', 'admin')
const chief = person('chief', 'chief')
const owner = { ...person('owner', 'chief'), email: ' Owner@Example.com' }

type Me = typeof user
const as = (me: Me, impersonatedBy: string | null = null) => ({ user: me, session: { id: 's1', impersonatedBy } })
const session = { id: 's1', impersonatedBy: null }

const CHANGES = ['rename', 'email', 'ban', 'unban', 'remove', 'role', 'impersonate'] satisfies PeopleAction[]
const allowed = (me: ReturnType<typeof as>, target: Me): string[] =>
  CHANGES.filter((action) => ladder.can(me, target, action))

describe('лестница ролей', () => {
  test('младшего и равного менять можно, старшего — нет', () => {
    expect(allowed(as(chief), admin)).toEqual(CHANGES)
    expect(allowed(as(admin), person('admin-2', 'admin'))).toEqual(CHANGES)
    expect(allowed(as(admin), chief)).toEqual([])
    expect(allowed(as(user), admin)).toEqual([])
  })

  test('без роли — самый младший; роль, которой нет в списке, не меняет никого, и её не трогает никто', () => {
    const blank = person('blank', null)
    const alien = person('alien', 'robot')
    expect(allowed(as(admin), blank)).toEqual(CHANGES)
    expect(allowed(as(blank), admin)).toEqual([])
    expect(allowed(as(alien), blank)).toEqual([])
    expect(allowed(as(chief), alien)).toEqual([])
  })

  test('роль выдают и заводят с ней не выше своей', () => {
    const grants = ['user', 'admin', 'chief', 'robot'].filter((role) => ladder.can(as(admin), user, 'role', { role }))
    expect(grants).toEqual(['user', 'admin'])
    const newcomers = ['user', 'admin', 'chief', 'robot'].filter((role) =>
      ladder.can(as(admin), { role, email: 'new@example.com' }, 'create'),
    )
    expect(newcomers).toEqual(['user', 'admin'])
    expect(ladder.can(as(admin), chief, 'role', { role: 'user' })).toBe(false)
  })
})

describe('права из базы', () => {
  const rights = definePeoplePolicy({
    outranks: byPermissions(({ permissions }: { permissions: readonly string[] }) => permissions),
  })
  const holder = (id: string, ...permissions: string[]) => ({ id, permissions })
  const head = { user: holder('head', 'viewOrders', 'editOrders', 'editUsers'), session }

  test('человека меняет тот, у кого есть все его права', () => {
    expect(rights.can(head, holder('a', 'viewOrders'), 'ban')).toBe(true)
    expect(rights.can(head, holder('a'), 'ban')).toBe(true)
    expect(rights.can(head, holder('a', 'viewOrders', 'viewMoney'), 'ban')).toBe(false)
    /* A personal extra grant outweighs the role: one permission the actor lacks, and the person is no longer junior. */
    expect(rights.can(head, holder('a', 'viewMoney'), 'rename')).toBe(false)
  })

  test('выдать право или роль может тот, у кого всё это есть самого', () => {
    const target = holder('a', 'viewOrders')
    expect(rights.can(head, target, 'role', { permissions: ['viewOrders', 'editOrders'] })).toBe(true)
    expect(rights.can(head, target, 'role', { permissions: ['viewOrders', 'viewMoney'] })).toBe(false)
    expect(rights.can(head, { permissions: ['viewMoney'] }, 'create')).toBe(false)
    // @ts-expect-error -- the role alone is not enough: the policy cannot learn from it which permissions come with it
    rights.can(head, target, 'role', { role: 'admin' })
  })

  test('администратор вне матрицы прав — своё условие поверх byPermissions', () => {
    interface Rank {
      role: string
      permissions: readonly string[]
    }
    const holdsAll = byPermissions((someone: Rank) => someone.permissions)
    const matrix = definePeoplePolicy({
      outranks: (me: Rank, other: Rank) => me.role === 'admin' || (other.role !== 'admin' && holdsAll(me, other)),
    })
    const boss = { id: 'boss', role: 'admin', permissions: ['editUsers'] }
    const seller = { id: 'seller', role: 'seller', permissions: ['viewOrders', 'editOrders'] }
    const almost = { id: 'almost', role: 'seller', permissions: ['editUsers', 'viewOrders', 'editOrders'] }
    expect(matrix.can({ user: boss, session }, seller, 'ban')).toBe(true)
    expect(matrix.can({ user: almost, session }, seller, 'ban')).toBe(true)
    expect(matrix.can({ user: almost, session }, boss, 'ban')).toBe(false)
  })
})

describe('форма шлёт карточку целиком: прежнее в ней — не правка', () => {
  test('прежняя роль себе проходит, другая — нет', () => {
    const own = (me: ReturnType<typeof as>, target: Me, role: string) => ladder.can(me, target, 'role', { role })
    expect(['user', 'admin', 'chief'].filter((role) => own(as(admin), admin, role))).toEqual(['admin'])
    expect(own(as(owner), owner, 'chief')).toBe(true)
    /* From inside a visit not even the former role passes: the card of the one who came is view-only there. */
    const visit = as(person('chief-2', 'chief'), 'chief')
    expect(['user', 'admin', 'chief'].filter((role) => own(visit, chief, role))).toEqual([])
  })

  test('старшему и владельцу не записать и прежнее: вместе с ролью ручка кончает входы человека', () => {
    expect(ladder.can(as(admin), chief, 'role', { role: 'chief' })).toBe(false)
    expect(ladder.can(as(admin), chief, 'email', { email: chief.email })).toBe(false)
    expect(ladder.can(as(chief), owner, 'role', { role: 'chief' })).toBe(false)
  })

  test('права списком: порядок не важен, а лишнее, недостающее и повтор вместо нового — правка', () => {
    const rights = definePeoplePolicy({
      outranks: byPermissions(({ permissions }: { permissions: readonly string[] }) => permissions),
    })
    const save = (current: string[], permissions: string[]) => {
      const me = { id: 'me', permissions: current }
      return rights.can({ user: me, session }, me, 'role', { permissions })
    }
    expect(save(['a', 'b'], ['b', 'a'])).toBe(true)
    expect(save(['a', 'b'], ['a'])).toBe(false)
    expect(save(['a', 'b'], ['a', 'b', 'c'])).toBe(false)
    expect(save(['a', 'b'], ['a', 'a'])).toBe(false)
  })

  test('там, где равных менять нельзя, своя карточка всё равно сохраняется', () => {
    const steps = ['user', 'admin', 'chief']
    const strict = definePeoplePolicy({
      outranks: (me: { role: string | null }, other: { role: string | null }) =>
        steps.indexOf(me.role ?? 'user') > steps.indexOf(other.role ?? 'user'),
    })
    expect(strict.can(as(admin), admin, 'role', { role: 'admin' })).toBe(true)
    expect(strict.can(as(admin), person('admin-2', 'admin'), 'role', { role: 'admin' })).toBe(false)
  })
})

describe('себя', () => {
  const PERMITTED = ['rename', 'email', 'unban']

  test('не блокируют, не удаляют, роль себе не меняют', () => {
    expect(allowed(as(chief), chief)).toEqual(PERMITTED)
    expect(ladder.can(as(chief), chief, 'role', { role: 'user' })).toBe(false)
  })

  test('from inside a visit neither card may be changed: the visited person’s or one’s own', () => {
    const visit = as(person('chief-2', 'chief'), 'chief')
    for (const card of [chief, person('chief-2', 'chief')]) {
      expect(allowed(visit, card)).toEqual([])
      expect(ladder.refusal(visit, card, 'role', { role: 'chief' })).toBe(
        'Вы вошли как этот человек: имя, фото и устройства меняет только он сам',
      )
    }
    expect(allowed(visit, user)).toEqual(CHANGES.filter((action) => action !== 'impersonate'))
  })

  test('кто вошёл на самом деле, назвать обязаны, хоть и пустым', () => {
    // @ts-expect-error -- without `impersonatedBy`, someone logged in "as" another would ban their real self
    ladder.can({ user: chief, session: { id: 's1' } }, user, 'ban')
    expect(ladder.can({ user: chief, session: { id: 's1', impersonatedBy: undefined } }, user, 'ban')).toBe(true)
  })

  test('из входа «как» под третьим не войти: след настоящего человека потерялся бы', () => {
    expect(ladder.can(as(chief, 'chief-2'), user, 'impersonate')).toBe(false)
    expect(ladder.can(as(chief, 'chief-2'), user, 'rename')).toBe(true)
  })
})

describe('закреплённый владелец', () => {
  test('равный не меняет его ничем, регистр и пробелы адреса не важны', () => {
    expect(allowed(as(chief), owner)).toEqual([])
    expect(allowed(as(chief), { ...owner, email: OWNER })).toEqual([])
  })

  test('сам он себя меняет, но из входа «как он» — уже не он', () => {
    expect(allowed(as(owner), owner)).toEqual(['rename', 'unban'])
    expect(allowed(as(owner, 'chief'), owner)).toEqual([])
    expect(allowed(as(owner), chief)).toEqual(CHANGES)
  })

  test('его адрес никому не присвоить: по нему портал узнаёт владельца', () => {
    expect(ladder.can(as(chief), user, 'email', { email: ' OWNER@example.com ' })).toBe(false)
    expect(ladder.can(as(chief), user, 'email', { email: 'new@example.com' })).toBe(true)
    expect(ladder.can(as(owner), user, 'email', { email: OWNER })).toBe(false)
  })

  test('на его адрес никого не завести: с ролью ниже нужной владелец остался бы навсегда', () => {
    expect(ladder.can(as(chief), { role: 'chief', email: ' OWNER@example.com ' }, 'create')).toBe(false)
    expect(ladder.can(as(owner), { role: 'user', email: OWNER }, 'create')).toBe(false)
    expect(ladder.can(as(chief), { role: 'chief', email: 'new@example.com' }, 'create')).toBe(true)
  })

  test('почту себе не меняет и он сам, а форма с прежним адресом проходит', () => {
    expect(ladder.can(as(owner), owner, 'email', { email: 'new@example.com' })).toBe(false)
    expect(ladder.can(as(owner), owner, 'email', { email: OWNER })).toBe(true)
  })

  test.each(['', '  ', null, undefined])('пустая настройка (%p) не совпадает ни с кем', (setting) => {
    const policy = definePeoplePolicy({ outranks: byRank(['user', 'admin', 'chief']), owner: setting })
    for (const email of ['', ' ', null, undefined]) {
      expect(policy.can(as(chief), { id: 'a', role: 'user', email }, 'ban')).toBe(true)
      expect(policy.isOwner({ email })).toBe(false)
    }
    /* On a test stand the email can be empty, and a forgotten email must be detected there too. */
    expect(() => policy.can(as(chief), { id: 'a', role: 'user' }, 'ban')).toThrow('email')
  })

  test('isOwner узнаёт его так же, как правило', () => {
    expect(ladder.isOwner(owner)).toBe(true)
    expect(ladder.isOwner(chief)).toBe(false)
    // @ts-expect-error -- without an email the owner would pass for an ordinary person
    ladder.isOwner({ id: 'owner' })
  })
})

test('поле, которое забыли прочитать, — ошибка, а не «можно»', () => {
  const { id, role, email } = admin
  expect(() => ladder.can(as(chief), { id, role }, 'ban')).toThrow('email')
  expect(() => ladder.can(as(chief), { role }, 'create')).toThrow('email')
  // @ts-expect-error -- the target's role is required
  expect(() => ladder.can(as(chief), { id, email }, 'ban')).toThrow('role')
  // @ts-expect-error -- and so is the role of the person being created
  expect(() => ladder.can(as(chief), { email }, 'create')).toThrow('role')
  /* There is no owner, so the rule does not need the email. */
  expect(definePeoplePolicy({ outranks: byRank(['user', 'admin', 'chief']) }).can(as(chief), { id, role }, 'ban')).toBe(
    true,
  )
})

test('равных менять нельзя, а своё имя и почту — можно', () => {
  const steps = ['user', 'admin', 'chief']
  const strict = definePeoplePolicy({
    outranks: (me: { role: string | null }, other: { role: string | null }) =>
      steps.indexOf(me.role ?? 'user') > steps.indexOf(other.role ?? 'user'),
  })
  expect(strict.can(as(admin), person('admin-2', 'admin'), 'rename')).toBe(false)
  expect(strict.can(as(admin), admin, 'rename')).toBe(true)
  expect(strict.can(as(admin), admin, 'email', { email: 'new@example.com' })).toBe(true)
  expect(strict.can(as(admin, 'chief'), admin, 'rename')).toBe(false)
})

test('вход «как» бывает строже правки: равного менять можно, а войти под ним — нет', () => {
  const rank = byRank(['user', 'admin', 'chief'])
  const policy = definePeoplePolicy({ outranks: rank, mayImpersonate: (me, other) => !rank(other, me) })
  const equal = person('admin-2', 'admin')
  expect(CHANGES.filter((action) => !policy.can(as(admin), equal, action))).toEqual(['impersonate'])
  expect(policy.can(as(admin), user, 'impersonate')).toBe(true)
  /* Only stricter: the setting will not allow impersonating a senior. */
  const loose = definePeoplePolicy({ outranks: rank, mayImpersonate: () => true })
  expect(loose.can(as(admin), chief, 'impersonate')).toBe(false)
  expect(policy.refusal(as(admin), equal, 'impersonate')).toBe('Войти под этим человеком вам нельзя')
})

test('под заблокированным не войти, а срок вышел — можно', () => {
  const inDays = (days: number) => new Date(Date.now() + days * 86_400_000)
  const enter = (fields: object) => ladder.can(as(chief), { ...user, ...fields }, 'impersonate')
  expect(enter({ banned: true })).toBe(false)
  expect(enter({ banned: true, banExpires: null })).toBe(false)
  expect(enter({ banned: true, banExpires: inDays(1) })).toBe(false)
  expect(enter({ banned: true, banExpires: inDays(1).toJSON() })).toBe(false)
  expect(enter({ banned: true, banExpires: inDays(-1) })).toBe(true)
  /* In the browser tab the date arrives as a string. */
  expect(enter({ banned: true, banExpires: inDays(-1).toJSON() })).toBe(true)
  expect(enter({ banned: false })).toBe(true)
})

test('сессии нет — нельзя: во вкладке она ещё не пришла, а в хуке Better Auth её чтение упало', () => {
  for (const nobody of [null, undefined]) {
    expect(ladder.can(nobody, user, 'rename')).toBe(false)
    expect(ladder.refusal(nobody, user, 'impersonate')).toBe('Требуется авторизация')
  }
})

describe('assert', () => {
  const thrownBy = (act: () => void): unknown => {
    try {
      act()
    } catch (error) {
      return error
    }
    return undefined
  }
  const answer = async (error: unknown) => {
    const app = new H3().all(
      '/',
      defineHandler(() => {
        throw error
      }),
    )
    const response = await app.request('/')
    return { status: response.status, headers: Object.fromEntries(response.headers), body: await response.json() }
  }

  test('можно — молчит', () => {
    expect(thrownBy(() => ladder.assert(as(chief), user, 'ban'))).toBeUndefined()
    expect(thrownBy(() => ladder.assert(as(chief), user, 'role', { role: 'admin' }))).toBeUndefined()
  })

  test('нельзя — тот же ответ, что у forbiddenAppError, и Sentry считает его намеренным', async () => {
    const error = thrownBy(() => ladder.assert(as(admin), chief, 'ban'))
    const message = 'У этого человека есть права, которых нет у вас: менять его нельзя'
    expect(await answer(error)).toEqual(await answer(forbiddenAppError(message)))
    expect(HTTPError.isError(error)).toBe(true)
    expect(isDeliberateRefusal(error)).toBe(true)
    expect(describeFailure(error)).toMatchObject({ kind: 'forbidden', code: 'FORBIDDEN', text: message })
  })

  test.each<[string, () => void]>([
    ['Нельзя заблокировать себя', () => ladder.assert(as(chief), chief, 'ban')],
    ['Нельзя удалить себя', () => ladder.assert(as(chief), chief, 'remove')],
    ['Нельзя менять роль самому себе', () => ladder.assert(as(chief), chief, 'role', { role: 'user' })],
    [
      'У этого человека есть права, которых нет у вас: войти под ним нельзя',
      () => ladder.assert(as(admin), chief, 'impersonate'),
    ],
    ['Владельца портала меняет только он сам', () => ladder.assert(as(chief), owner, 'rename')],
    ['Под владельцем портала войти нельзя', () => ladder.assert(as(chief), owner, 'impersonate')],
    [
      'Почта владельца закреплена в настройках портала, меняют её там',
      () => ladder.assert(as(owner), owner, 'email', { email: 'new@example.com' }),
    ],
    ['Этот адрес закреплён за владельцем портала', () => ladder.assert(as(chief), user, 'email', { email: OWNER })],
    [
      'Этот адрес закреплён за владельцем портала',
      () => ladder.assert(as(chief), { role: 'user', email: OWNER }, 'create'),
    ],
    ['Нельзя выдать права, которых нет у вас', () => ladder.assert(as(admin), user, 'role', { role: 'chief' })],
    [
      'Нельзя выдать права, которых нет у вас',
      () => ladder.assert(as(admin), { role: 'chief', email: 'new@example.com' }, 'create'),
    ],
    [
      'Человек заблокирован, войти под ним нельзя',
      () => ladder.assert(as(chief), { ...user, banned: true }, 'impersonate'),
    ],
    [
      'Вы уже вошли под чужим именем, сначала вернитесь к себе',
      () => ladder.assert(as(chief, 'chief-2'), user, 'impersonate'),
    ],
  ])('слова: %s', (message, act) => {
    expect(thrownBy(act)).toMatchObject({ status: 403, message })
  })

  test('те же слова без отказа — экрану, а можно — пусто', () => {
    expect(ladder.refusal(as(chief), chief, 'ban')).toBe('Нельзя заблокировать себя')
    expect(ladder.refusal(as(admin), user, 'role', { role: 'chief' })).toBe('Нельзя выдать права, которых нет у вас')
    expect(ladder.refusal(as(admin), user, 'role')).toBeUndefined()
  })

  test('каким человек станет, серверу обязаны сказать', () => {
    // @ts-expect-error -- without the new role there is no way to see that it cannot be granted
    ladder.assert(as(chief), user, 'role')
    // @ts-expect-error -- without the new address there is no way to see that it is the owner's
    ladder.assert(as(chief), user, 'email')
  })
})

test('во вкладку едет только само правило', async () => {
  const { outputs } = await Bun.build({
    entrypoints: [join(import.meta.dir, '../../src/people/index.ts')],
    target: 'browser',
    minify: true,
  })
  const code = await outputs[0]!.text()
  /* With all its words: a bare bundler, unlike a build of a portal, does not put them where they are read. */
  expect(code.length).toBeLessThan(3000)
})
