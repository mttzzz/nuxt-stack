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

export interface PeopleKit {
  /** Роли от младшей к старшей. У прав из базы — любые, где у каждой следующей есть все права предыдущей. */
  ranks: readonly string[]
  /** Кто управляет людьми, младший первым. */
  managers: readonly string[]
  /** Новый человек с этой ролью, уже вошедший. */
  person: (role: string) => Promise<Person>
  /** `undefined` — человека нет, и помеченного удалённым тоже. */
  read: (id: string) => Promise<PersonRow | undefined>
  /** Сколько сессий у человека вместе с входами, которые он открыл под чужим именем: `userId` или `impersonatedBy`. */
  sessions: (id: string) => Promise<number>
  /** Запросы, которые человека меняют; значение нового имени и адреса — любое, каждый раз другое. */
  act: { rename?: Act; changeEmail?: Act; ban?: Act; unban?: Act; remove?: Act }
  setRole?: (actor: Person, target: string, role: string) => Promise<Response>
  create?: (actor: Person, role: string) => Promise<Response>
  /** Вход «как» под `target`; cookie нового входа — в ответе. */
  impersonate?: Act
  /** Владелец, чей адрес закреплён в настройках: его не трогает и равный. */
  protectedPerson?: () => Promise<Person>
}

/* По нарастающей: владелец на все правила один, и без адреса или удалённый он сломал бы следующие. */
const WORDS = {
  rename: 'переименовать',
  ban: 'заблокировать',
  unban: 'разблокировать',
  changeEmail: 'сменить почту',
  remove: 'удалить',
} satisfies Record<keyof PeopleKit['act'], string>

/* Better Auth приводит `userId` к строке, и `["…"]` в теле — тот же человек. Правило, которое ищет его как есть, никого не находит и
   пропускает. */
const LISTED = 'не войти под ним и списком из одного id'
const listed =
  (enter: Act): Act =>
  (me, id) =>
    /* В JSON тела уходит список: так пишет тот, кто обходит правило. */
    enter(me, [id] as unknown as string)

const GUEST: Person = { id: 'guest', cookie: '' }
const UNKNOWN_ROLE = 'no-such-role'

const isRefused = ({ status }: Response): boolean => status >= 400 && status < 500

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
  create,
  impersonate,
  protectedPerson,
}: PeopleKit): void {
  const youngest = ranks[0]!
  const next = ranks[1]!
  const top = managers.at(-1)!
  const changes = Object.entries(WORDS).flatMap(([name, word]) => {
    const run = act[name as keyof typeof WORDS]
    return run ? [{ word, run }] : []
  })
  const demote: Act | undefined = setRole && ((me, id) => setRole(me, id, youngest))
  const promote: Act | undefined = setRole && ((me, id) => setRole(me, id, next))
  const demotion = demote ? [{ word: 'понизить', run: demote }] : []
  const promotion = promote ? [{ word: 'повысить', run: promote }] : []
  /* Чего человек не делает с собой. */
  const againstOneself = [...changes.filter(({ run }) => run === act.ban || run === act.remove), ...demotion]

  /* Без своей сессии человек был бы гостем, и отказ ему ничего бы не доказал. */
  async function signedIn(entering: Promise<Person>, name: string): Promise<Person> {
    const entered = await entering
    expect(await sessions(entered.id), `${name} не открыл сессию`).toBeGreaterThan(0)
    return entered
  }
  /** Новый человек. */
  const person = (role: string): Promise<Person> => signedIn(enroll(role), `person('${role}')`)

  async function readExisting({ id }: Person): Promise<PersonRow | undefined> {
    const row = await read(id)
    expect(row, 'человека нет в базе, и отказ ничего бы не доказал').toBeDefined()
    return row
  }

  /** Отказано, и человек в базе прежний. */
  async function expectUntouched(run: Act, me: Person, target: Person): Promise<void> {
    const before = await readExisting(target)
    const response = await run(me, target.id)
    expect({ status: response.status, isRefused: isRefused(response), after: await read(target.id) }).toEqual({
      status: response.status,
      isRefused: true,
      after: before,
    })
  }

  /** Отказано, и сессии под человеком нет: отказ после её создания ничего бы не значил. */
  async function expectNotEntered(enter: Act, me: Person, target: Person): Promise<void> {
    await readExisting(target)
    const before = await sessions(target.id)
    const response = await enter(me, target.id)
    expect({ status: response.status, isRefused: isRefused(response), sessions: await sessions(target.id) }).toEqual({
      status: response.status,
      isRefused: true,
      sessions: before,
    })
  }

  /** Вошедший «как» равный: дальше запросы идут его cookie. Портал под равным не пускает — такого входа не бывает. */
  async function visit(enter: Act, me: Person): Promise<Person | undefined> {
    const equal = await person(top)
    const response = await enter(me, equal.id)
    if (!response.ok) return undefined
    const cookie = cookiesAfter(response, me.cookie)
    expect(cookie, 'ответ на вход «как» не сменил cookie: дальше ходил бы тот же человек').not.toBe(me.cookie)
    return { id: equal.id, cookie }
  }

  /** `own` — сколько у человека своих сессий. */
  async function resident(role = managers[0]!): Promise<{ subject: Person; own: number }> {
    const subject = await person(role)
    return { subject, own: await sessions(subject.id) }
  }

  /** Человек, вошедший под чужим именем: самый младший из тех, кому это можно. В `own` этого входа нет. */
  async function visitor(enter: Act): Promise<{ subject: Person; own: number }> {
    const other = await person(youngest)
    for (const role of managers) {
      const { subject, own } = await resident(role)
      if (!(await enter(subject, other.id)).ok) continue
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
          const before = await read(target.id)
          await expectDone(await run(me, target.id))
          const after = await read(target.id)
          expect(after?.[field]).not.toBe(before?.[field])
          expect(after?.[field]).toBeTruthy()
        })
      }

      const { ban, unban, remove } = act
      if (ban) {
        it(unban ? 'заблокировать и вернуть' : 'заблокировать', async () => {
          const [me, target] = await pair()
          await expectDone(await ban(me, target.id))
          expect((await read(target.id))?.banned).toBe(true)
          if (unban === undefined) return
          await expectDone(await unban(me, target.id))
          expect((await read(target.id))?.banned).not.toBe(true)
        })
      }
      if (remove) {
        it('удалить', async () => {
          const [me, target] = await pair()
          await expectDone(await remove(me, target.id))
          expect(await read(target.id)).toBeUndefined()
        })
      }
      if (setRole) {
        it('повысить и понизить', async () => {
          const [me, target] = await pair()
          await expectDone(await setRole(me, target.id, next))
          expect((await read(target.id))?.role).toBe(next)
          await expectDone(await setRole(me, target.id, youngest))
          expect((await read(target.id))?.role).toBe(youngest)
        })
      }
      if (create) {
        it('завести нового', async () => {
          await expectDone(await create(await person(top), youngest))
        })
      }
      if (impersonate) {
        it('войти под ним', async () => {
          const [me, target] = await pair()
          const before = await sessions(target.id)
          await expectDone(await impersonate(me, target.id))
          expect(await sessions(target.id)).toBe(before + 1)
        })
      }
    })

    for (const stranger of ['гость', ...ranks.filter((role) => !managers.includes(role))]) {
      describe(`${stranger} людьми не управляет`, () => {
        const come = () => (stranger === 'гость' ? Promise.resolve(GUEST) : person(stranger))

        for (const { word, run } of [...changes, ...promotion]) {
          it(`не ${word}`, async () => {
            await expectUntouched(run, await come(), await person(youngest))
          })
        }
        if (setRole && stranger !== 'гость') {
          it('себя не повысить', async () => {
            const me = await come()
            await expectUntouched((actor, id) => setRole(actor, id, top), me, me)
          })
        }
        if (create) {
          it('никого не завести', async () => {
            expect(isRefused(await create(await come(), youngest))).toBe(true)
          })
        }
        if (impersonate) {
          it('ни под кем не войти', async () => {
            await expectNotEntered(impersonate, await come(), await person(youngest))
          })
        }
      })
    }

    for (const manager of managers) {
      for (const senior of ranks.slice(ranks.indexOf(manager) + 1)) {
        describe(`${manager} и старший (${senior})`, () => {
          for (const { word, run } of [...changes, ...demotion]) {
            it(`не ${word}`, async () => {
              await expectUntouched(run, await person(manager), await person(senior))
            })
          }
          if (setRole) {
            it('никого до него не поднять', async () => {
              await expectUntouched((me, id) => setRole(me, id, senior), await person(manager), await person(youngest))
            })
            it('себя до него не поднять', async () => {
              const me = await person(manager)
              await expectUntouched((actor, id) => setRole(actor, id, senior), me, me)
            })
          }
          if (create) {
            it('не завести такого', async () => {
              expect(isRefused(await create(await person(manager), senior))).toBe(true)
            })
          }
          if (impersonate) {
            it('не войти под ним', async () => {
              await expectNotEntered(impersonate, await person(manager), await person(senior))
            })
            it(LISTED, async () => {
              await expectNotEntered(listed(impersonate), await person(manager), await person(senior))
            })
          }
        })
      }

      for (const { word, run } of againstOneself) {
        it(`${manager}: себя не ${word}`, async () => {
          const me = await person(manager)
          await expectUntouched(run, me, me)
        })
      }
    }

    if (setRole) {
      it('роли, которой нет, не назначить', async () => {
        await expectUntouched((me, id) => setRole(me, id, UNKNOWN_ROLE), await person(top), await person(youngest))
      })
    }
    if (create) {
      it('с ролью, которой нет, никого не завести', async () => {
        expect(isRefused(await create(await person(top), UNKNOWN_ROLE))).toBe(true)
      })
    }

    if (impersonate) {
      describe('вход «как»', () => {
        const { ban } = act
        if (ban) {
          it('под заблокированным не войти', async () => {
            const [me, target] = [await person(top), await person(youngest)]
            await expectDone(await ban(me, target.id))
            await expectNotEntered(impersonate, me, target)
          })
        }

        /* Для сервера он теперь другой человек, и сравнить с собой надо того, кто вошёл на самом деле. */
        for (const { word, run } of againstOneself) {
          it(`из него себя настоящего не ${word}`, async () => {
            const me = await person(top)
            const guise = await visit(impersonate, me)
            if (guise) await expectUntouched(run, guise, me)
          })
        }

        /* В сессию записали бы того, под кем вошли: блокировка настоящего человека этот вход уже не кончит. */
        it('из него под третьим не войти', async () => {
          const guise = await visit(impersonate, await person(top))
          if (guise) await expectNotEntered(impersonate, guise, await person(youngest))
        })
      })
    }

    /* Входы «как» записаны на чужого человека: ни каскад базы, ни удаление «его» сессий их не заденет. */
    const ends = [
      { name: 'блокировка', run: act.ban, isGone: true },
      { name: 'удаление', run: act.remove, isGone: true },
      { name: 'понижение', run: impersonate && demote, isGone: false },
    ]
    for (const { name, run, isGone } of ends) {
      if (run === undefined) continue
      it(`${name} кончает ${impersonate ? 'входы, открытые человеком под чужим именем' : 'сессии человека'}`, async () => {
        const boss = await (protectedPerson ? protectedPerson() : person(top))
        const { subject, own } = await (impersonate ? visitor(impersonate) : resident())
        await expectDone(await run(boss, subject.id))
        expect(await sessions(subject.id)).toBeLessThanOrEqual(isGone ? 0 : own)
      })
    }

    if (protectedPerson) {
      describe('закреплённый владелец и равный ему', () => {
        if (impersonate) {
          it('не войти под ним', async () => {
            await expectNotEntered(impersonate, await person(top), await protectedPerson())
          })
          it(LISTED, async () => {
            await expectNotEntered(listed(impersonate), await person(top), await protectedPerson())
          })
        }
        for (const { word, run } of [...demotion, ...changes]) {
          it(`не ${word}`, async () => {
            await expectUntouched(run, await person(top), await protectedPerson())
          })
        }
        /* По почте портал его и узнаёт: сменил — и вернуть адрес может только правка базы. */
        const { changeEmail } = act
        if (changeEmail) {
          it('сам себе почту не сменить', async () => {
            const owner = await signedIn(protectedPerson(), 'protectedPerson()')
            await expectUntouched(changeEmail, owner, owner)
          })
        }
      })
    }
  })
}
