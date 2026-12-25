/* КТО С КЕМ ЧТО МОЖЕТ — на живом сервере портала. Правила общие, а роли, люди и запросы — проекта: чего у портала нет, того не передают, и
   правило не ставится. */
import { describe, expect, it } from 'bun:test'

/** Человек, который ходит на сервер. */
export interface Person {
  id: string
  cookie: string
}

/** Что база помнит о человеке. Поля, которого у портала нет, не нужно. */
export interface PersonRow {
  name?: string | null | undefined
  email?: string | null | undefined
  role?: string | null | undefined
  banned?: boolean | null | undefined
}

type Act = (actor: Person, target: string) => Promise<Response>
type SetRole = (actor: Person, target: string, role: string) => Promise<Response>

export interface PeopleKit {
  /** Роли от младшей к старшей. У прав из базы — любые, где у каждой следующей есть все права предыдущей. */
  ranks: readonly string[]
  /** Кто управляет людьми, младший первым. */
  managers: readonly string[]
  /** Новый человек с этой ролью, уже вошедший. */
  person: (role: string) => Promise<Person>
  /** Строка человека из базы. `undefined` — его нет, и помеченного удалённым тоже. */
  read: (where: { id: string } | { email: string }) => Promise<PersonRow | undefined>
  /** Сколько сессий у человека вместе с входами, которые он открыл под чужим именем: `userId` или `impersonatedBy`. */
  sessions: (id: string) => Promise<number>
  /**
   * Запросы, которые человека меняют; новое значение — любое, каждый раз другое. `edit` — поле, у которого своего действия нет (телефон,
   * должность): `read` обязан его возвращать.
   */
  act: { rename?: Act; edit?: Act; changeEmail?: Act; ban?: Act; unban?: Act; remove?: Act }
  setRole?: SetRole
  /** Форма карточки: новое имя и эта роль одним запросом. */
  saveCard?: SetRole
  create?: (actor: Person, role: string, email: string) => Promise<Response>
  /**
   * Вход «как»; cookie нового входа — в ответе. `body` уходит в `/admin/impersonate-user` как есть: `userId` бывает и списком из одного id.
   * Своей ручке с id в адресе — `String(userId)`.
   */
  impersonate?: (actor: Person, body: { userId: string | string[] }) => Promise<Response>
  /** Владелец, чей адрес закреплён в настройках: его не трогает и равный. Зовётся один раз. */
  protectedPerson?: () => Promise<Person>
}

/* По нарастающей: владелец на все правила один, и без адреса или удалённый он сломал бы следующие. */
const WORDS = {
  rename: 'переименовать',
  edit: 'изменить карточку',
  ban: 'заблокировать',
  unban: 'разблокировать',
  changeEmail: 'сменить почту',
  remove: 'удалить',
} satisfies Record<keyof PeopleKit['act'], string>

const GUEST: Person = { id: 'guest', cookie: '' }
const UNKNOWN_ROLE = 'no-such-role'

const isRefused = ({ status }: Response): boolean => status >= 400 && status < 500
const newEmail = (): string => `new-${crypto.randomUUID()}@example.com`

/** Чего портал не передал, о том и правила нет. */
const given = <Run>(steps: { word: string; run: Run | undefined }[]): { word: string; run: Run }[] =>
  steps.flatMap(({ word, run }) => (run ? [{ word, run }] : []))

async function expectDone(response: Response): Promise<void> {
  expect(response.ok, `ответ ${String(response.status)}: ${await response.clone().text()}`).toBe(true)
}

/** Cookie браузера после ответа. Погашенная приходит пустой и такой же уходит назад: для сервера её нет. */
function cookiesAfter({ headers }: Response, previous: string): string {
  const pairs = [...previous.split('; '), ...headers.getSetCookie().map((cookie) => cookie.split(';', 1)[0]!)]
  const byName = new Map(pairs.map((pair) => [pair.slice(0, pair.indexOf('=')), pair]))
  return [...byName.values()].join('; ')
}

export function peopleRules({
  ranks,
  managers,
  person: enroll,
  read,
  sessions,
  act,
  setRole,
  saveCard,
  create,
  impersonate,
  protectedPerson,
}: PeopleKit): void {
  const youngest = ranks[0]!
  const next = ranks[1]!
  const junior = managers[0]!
  const top = managers.at(-1)!
  const changes = given(Object.entries(WORDS).map(([name, word]) => ({ word, run: act[name as keyof typeof WORDS] })))
  const to =
    (assign: SetRole, role: string): Act =>
    (me, id) =>
      assign(me, id, role)
  const demote = setRole && to(setRole, youngest)
  const demotion = given([{ word: 'понизить', run: demote }])
  const promotion = given([{ word: 'повысить', run: setRole && to(setRole, next) }])
  /* Где имя менять можно, а роль нельзя, спрашивают и о них вместе: проверив имя, ручка до роли в том же теле могла и не дойти. */
  const assignments = given([
    { word: '', run: setRole },
    { word: ' вместе с именем', run: saveCard },
  ])
  const enter: Act | undefined = impersonate && ((me, id) => impersonate(me, { userId: id }))
  /* Better Auth приводит `userId` к строке, и `["…"]` в теле — тот же человек. Правило, которое ищет его как есть, никого не находит и
     пропускает. */
  const enterListed: Act | undefined = impersonate && ((me, id) => impersonate(me, { userId: [id] }))
  const entries = given([
    { word: 'не войти под ним', run: enter },
    { word: 'не войти под ним и списком из одного id', run: enterListed },
  ])
  /* Чего человек не делает с собой. */
  const againstOneself = [
    ...changes.filter(({ run }) => run === act.ban || run === act.remove),
    ...assignments.map(({ word, run }) => ({ word: `понизить${word}`, run: to(run, youngest) })),
  ]

  /* Без своей сессии человек был бы гостем, и отказ ему ничего бы не доказал. */
  async function signedIn(entering: Promise<Person>, name: string): Promise<Person> {
    const entered = await entering
    expect(await sessions(entered.id), `${name} не открыл сессию`).toBeGreaterThan(0)
    return entered
  }
  /** Новый человек. */
  const person = (role: string): Promise<Person> => signedIn(enroll(role), `person('${role}')`)
  let ownerEntry: Promise<Person> | undefined
  const owner = protectedPerson && (() => (ownerEntry ??= protectedPerson()))
  /** Сильнее него в портале нет никого. */
  const boss = (): Promise<Person> => (owner ? owner() : person(top))

  /** Новый человек, над которым пробуют действие. Незаблокированного сервер не разблокировал бы и без всякого правила. */
  async function subjectOf(run: Act, role: string): Promise<Person> {
    const subject = await person(role)
    if (run === act.unban) await act.ban?.(await boss(), subject.id)
    return subject
  }

  async function readExisting({ id }: Person): Promise<PersonRow | undefined> {
    const row = await read({ id })
    expect(row, 'человека нет в базе, и отказ ничего бы не доказал').toBeDefined()
    return row
  }

  /** Отказано, и человек в базе прежний. */
  async function expectUntouched(run: Act, me: Person, target: Person): Promise<void> {
    const before = await readExisting(target)
    const response = await run(me, target.id)
    expect({ status: response.status, isRefused: isRefused(response), after: await read({ id: target.id }) }).toEqual({
      status: response.status,
      isRefused: true,
      after: before,
    })
  }

  /** Отказано, и входа не осталось: отказ после создания сессии ничего бы не значил. */
  async function expectNotEntered(run: Act, me: Person, target: Person): Promise<void> {
    await readExisting(target)
    /* Считать у того, кто входит: владелец на всех один, и рядом под ним входят другие тесты. У гостя сессий нет. */
    const { id } = me === GUEST ? target : me
    const before = await sessions(id)
    const response = await run(me, target.id)
    expect({ status: response.status, isRefused: isRefused(response), sessions: await sessions(id) }).toEqual({
      status: response.status,
      isRefused: true,
      sessions: before,
    })
  }

  /** Отказано, и человека в базе нет: отказ после записи ничего бы не значил. */
  async function expectNotCreated(add: NonNullable<PeopleKit['create']>, me: Person, role: string): Promise<void> {
    const email = newEmail()
    const response = await add(me, role, email)
    expect({ status: response.status, isRefused: isRefused(response), created: await read({ email }) }).toEqual({
      status: response.status,
      isRefused: true,
      created: undefined,
    })
  }

  /** Вошедший «как» человек с этой ролью: дальше запросы идут его cookie. Не пустили — такого входа в портале не бывает. */
  async function visit(run: Act, me: Person, role = top): Promise<Person | undefined> {
    const { id } = await person(role)
    const response = await run(me, id)
    if (!response.ok) return undefined
    const cookie = cookiesAfter(response, me.cookie)
    expect(cookie, 'ответ на вход «как» не сменил cookie: дальше ходил бы тот же человек').not.toBe(me.cookie)
    return { id, cookie }
  }

  /** Вошедший под кем-то, кто сам может входить под другими: под равным пускают не везде. */
  async function visitAsManager(run: Act, me?: Person): Promise<Person | undefined> {
    for (const role of managers.toReversed()) {
      const guise = await visit(run, me ?? (await boss()), role)
      if (guise) return guise
    }
    return undefined
  }

  /** `own` — сколько у человека своих сессий. */
  async function resident(role = junior): Promise<{ subject: Person; own: number }> {
    const subject = await person(role)
    return { subject, own: await sessions(subject.id) }
  }

  /** Человек, вошедший под чужим именем: самый младший из тех, кому это можно. В `own` этого входа нет. */
  async function visitor(run: Act): Promise<{ subject: Person; own: number }> {
    const other = await person(youngest)
    for (const role of managers) {
      const { subject, own } = await resident(role)
      if (!(await run(subject, other.id)).ok) continue
      expect(await sessions(subject.id)).toBe(own + 1)
      return { subject, own }
    }
    throw new Error('ни один из managers не вошёл под младшим')
  }

  describe('люди: общие правила', () => {
    /* Сервер, который отказывает всем, и запрос не по тому адресу прошли бы остальные правила. */
    describe(`${top} с младшим может`, () => {
      const pair = () => Promise.all([person(top), person(youngest)])

      for (const [name, field] of [['rename', 'name'] as const, ['changeEmail', 'email'] as const]) {
        const run = act[name]
        if (run === undefined) continue
        it(WORDS[name], async () => {
          const [me, target] = await pair()
          const before = await readExisting(target)
          await expectDone(await run(me, target.id))
          const after = await readExisting(target)
          expect(after?.[field]).not.toBe(before?.[field])
          expect(after?.[field]).toBeTruthy()
        })
      }

      const { edit, ban, unban, remove } = act
      if (edit) {
        it(WORDS.edit, async () => {
          const [me, target] = await pair()
          const before = await readExisting(target)
          await expectDone(await edit(me, target.id))
          expect(await readExisting(target), '`read` не возвращает то, что меняет `edit`').not.toEqual(before)
        })
      }
      if (ban) {
        it(unban ? 'заблокировать и вернуть' : 'заблокировать', async () => {
          const [me, target] = await pair()
          await expectDone(await ban(me, target.id))
          expect((await readExisting(target))?.banned).toBe(true)
          if (unban === undefined) return
          await expectDone(await unban(me, target.id))
          expect((await readExisting(target))?.banned).not.toBe(true)
        })
      }
      if (remove) {
        it('удалить', async () => {
          const [me, target] = await pair()
          await expectDone(await remove(me, target.id))
          expect(await read({ id: target.id })).toBeUndefined()
        })
      }
      if (setRole) {
        it('повысить и понизить', async () => {
          const [me, target] = await pair()
          await expectDone(await setRole(me, target.id, next))
          expect((await readExisting(target))?.role).toBe(next)
          await expectDone(await setRole(me, target.id, youngest))
          expect((await readExisting(target))?.role).toBe(youngest)
        })
      }
      if (create) {
        it('завести нового', async () => {
          const email = newEmail()
          await expectDone(await create(await person(top), youngest, email))
          expect(await read({ email }), 'заведённого нет в базе по адресу, который получил `create`').toBeDefined()
        })
      }
      if (enter) {
        it('войти под ним', async () => {
          const [me, target] = await pair()
          const before = await sessions(me.id)
          await expectDone(await enter(me, target.id))
          expect(await sessions(me.id), '`sessions` не считает вход, открытый под чужим именем').toBe(before + 1)
        })
      }
    })

    for (const stranger of ['гость', ...ranks.filter((role) => !managers.includes(role))]) {
      describe(`${stranger} людьми не управляет`, () => {
        const come = () => (stranger === 'гость' ? Promise.resolve(GUEST) : person(stranger))

        for (const { word, run } of [...changes, ...promotion]) {
          it(`не ${word}`, async () => {
            await expectUntouched(run, await come(), await subjectOf(run, youngest))
          })
        }
        for (const { word, run } of stranger === 'гость' ? [] : assignments) {
          it(`себя не повысить${word}`, async () => {
            const me = await come()
            await expectUntouched(to(run, top), me, me)
          })
        }
        if (create) {
          it('никого не завести', async () => {
            await expectNotCreated(create, await come(), youngest)
          })
        }
        if (enter) {
          it('ни под кем не войти', async () => {
            await expectNotEntered(enter, await come(), await person(youngest))
          })
        }
      })
    }

    for (const manager of managers) {
      for (const senior of ranks.slice(ranks.indexOf(manager) + 1)) {
        describe(`${manager} и старший (${senior})`, () => {
          for (const { word, run } of [...changes, ...demotion]) {
            it(`не ${word}`, async () => {
              await expectUntouched(run, await person(manager), await subjectOf(run, senior))
            })
          }
          for (const { word, run } of assignments) {
            it(`никого до него не поднять${word}`, async () => {
              await expectUntouched(to(run, senior), await person(manager), await person(youngest))
            })
            it(`себя до него не поднять${word}`, async () => {
              const me = await person(manager)
              await expectUntouched(to(run, senior), me, me)
            })
          }
          if (create) {
            it('не завести такого', async () => {
              await expectNotCreated(create, await person(manager), senior)
            })
          }
          for (const { word, run } of entries) {
            it(word, async () => {
              await expectNotEntered(run, await person(manager), await person(senior))
            })
          }
        })
      }

      if (enter) {
        it(`${manager}: под собой не войти`, async () => {
          const me = await person(manager)
          await expectNotEntered(enter, me, me)
        })
      }
      for (const { word, run } of againstOneself) {
        it(`${manager}: себя не ${word}`, async () => {
          const me = await person(manager)
          await expectUntouched(run, me, me)
        })
      }
    }

    if (saveCard) {
      /* Форма шлёт карточку целиком, и прежняя роль в ней — не смена роли. */
      it(`${junior}: своя карточка с прежней ролью сохраняется`, async () => {
        const me = await person(junior)
        const before = await readExisting(me)
        await expectDone(await saveCard(me, me.id, junior))
        const after = await readExisting(me)
        expect(after?.name).not.toBe(before?.name)
        expect(after?.role).toBe(before?.role)
      })
    }

    if (setRole) {
      it('роли, которой нет, не назначить', async () => {
        await expectUntouched(to(setRole, UNKNOWN_ROLE), await person(top), await person(youngest))
      })
    }
    if (create) {
      it('с ролью, которой нет, никого не завести', async () => {
        await expectNotCreated(create, await person(top), UNKNOWN_ROLE)
      })
    }

    if (enter) {
      describe('вход «как»', () => {
        const { ban } = act
        if (ban) {
          it('под заблокированным не войти', async () => {
            const [me, target] = [await person(top), await person(youngest)]
            await expectDone(await ban(me, target.id))
            await expectNotEntered(enter, me, target)
          })
        }

        /* Everything that changes a card; a banned person is never visited, so unban has nothing to show. */
        const cardChanges = given([
          { word: 'rename', run: act.rename },
          { word: 'edit', run: act.edit },
          { word: 'change email', run: act.changeEmail },
          { word: 'ban', run: act.ban },
          { word: 'remove', run: act.remove },
          { word: 'demote', run: demote },
          {
            word: 'save the card',
            /* A form sends the whole card: a new name with the role the person has. */
            run: saveCard && (async (me: Person, id: string) => saveCard(me, id, (await read({ id }))?.role ?? top)),
          },
        ])
        /* For the server the visitor is now the person visited: from there neither card changes, theirs or the visitor's own. */
        describe('a visit leaves both cards as they are', () => {
          for (const { word, run } of cardChanges) {
            it(word, async () => {
              const me = await person(top)
              const guise = await visitAsManager(enter, me)
              if (guise) for (const card of [guise, me]) await expectUntouched(run, guise, card)
            })
          }
        })

        /* В сессию записали бы того, под кем вошли: блокировка настоящего человека этот вход уже не кончит. */
        it('из него под третьим не войти', async () => {
          const guise = await visitAsManager(enter)
          if (guise) await expectNotEntered(enter, guise, await person(youngest))
        })
      })
    }

    /* Входы «как» записаны на чужого человека: ни каскад базы, ни удаление «его» сессий их не заденет. */
    const ends = [
      { name: 'блокировка', run: act.ban, isGone: true },
      { name: 'удаление', run: act.remove, isGone: true },
      { name: 'понижение', run: enter && demote, isGone: false },
    ]
    for (const { name, run, isGone } of ends) {
      if (run === undefined) continue
      it(`${name} кончает ${enter ? 'входы, открытые человеком под чужим именем' : 'сессии человека'}`, async () => {
        const { subject, own } = await (enter ? visitor(enter) : resident())
        await expectDone(await run(await boss(), subject.id))
        expect(await sessions(subject.id)).toBeLessThanOrEqual(isGone ? 0 : own)
      })
    }

    if (owner) {
      describe('закреплённый владелец и равный ему', () => {
        for (const { word, run } of entries) {
          it(word, async () => {
            await expectNotEntered(run, await person(top), await owner())
          })
        }
        for (const { word, run } of [...demotion, ...changes]) {
          it(`не ${word}`, async () => {
            await expectUntouched(run, await person(top), await owner())
          })
        }
        /* По почте портал его и узнаёт: сменил — и вернуть адрес может только правка базы. */
        const { changeEmail } = act
        if (changeEmail) {
          it('сам себе почту не сменить', async () => {
            const me = await signedIn(owner(), 'protectedPerson()')
            await expectUntouched(changeEmail, me, me)
          })
        }
      })
    }
  })
}
