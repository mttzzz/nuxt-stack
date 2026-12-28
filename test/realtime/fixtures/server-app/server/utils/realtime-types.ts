import { type Changed, defineRealtime, type Told } from '@mttzzz/nuxt-stack/realtime'

import type realtime from '../realtime'
import { tables } from '../realtime-tables'
import { db } from './db'

/* Never called: what a portal may write and, under each `@ts-expect-error`, what it may not. */

interface Topics {
  shifts: Changed<{ group: string; days: string[] }>
  settings: Changed
  notice: Told<{ id: string; unread: number }>
}

export function compiled(portal: typeof realtime, id: string, circle: string) {
  void portal.tell(`group/${id}`, 'shifts', { group: id, days: [] })
  void portal.tell([`group/${id}`, `user/${id}`], 'notice', { id, unread: 1 }, { key: id })
  void portal.tell('all', 'settings')
  void portal.tell(`item/claim/${id}`, 'settings', {}, { key: id })

  /* `changed` of the package's own parts. */
  const people: string[] = [id, 'team']
  void portal.tell(
    people.map((each) => (each === 'team' ? 'group/voice-team' : (`user/${each}` as const))),
    'notice',
    { id, unread: 1 },
  )

  // @ts-expect-error a topic takes its own data
  void portal.tell(`group/${id}`, 'shifts', { id, unread: 1 })
  // @ts-expect-error nothing beside its own data
  void portal.tell(`user/${id}`, 'notice', { id, unread: 1, phone: '' })
  // @ts-expect-error a topic with data does not go without them
  void portal.tell(`group/${id}`, 'shifts')
  // @ts-expect-error no such topic
  void portal.tell(`group/${id}`, 'orders', {})
  // @ts-expect-error no such kind of a circle
  void portal.tell(`team/${id}`, 'settings')
  // @ts-expect-error any string is not a circle
  void portal.tell(circle, 'settings')
  // @ts-expect-error `shifts` is not named in `toAll`
  void portal.tell('all', 'shifts', { group: id, days: [] })
  // @ts-expect-error not in a list either
  void portal.tell(['all', `group/${id}`], 'shifts', { group: id, days: [] })
}

defineRealtime<Topics>({})
defineRealtime<Topics>({ db, tables })
// @ts-expect-error changes are read from the database
defineRealtime<Topics>({ tables })
// @ts-expect-error a table and a topic of one name
defineRealtime<Topics>({ db, tables: { ...tables, shifts: 'nobody looks at it live' } })
defineRealtime<Topics, 'settings'>({ toAll: { settings: 'the menu of everybody' } })
// @ts-expect-error the reason has to be given
defineRealtime<Topics, 'settings'>({})
// @ts-expect-error a topic with a reason is named in the type
defineRealtime<Topics>({ toAll: { settings: 'the menu of everybody' } })
// @ts-expect-error data of a person do not go to everybody
defineRealtime<Topics, 'notice'>({ toAll: { notice: 'no' } })
// @ts-expect-error a circle of the project is a circle
defineRealtime<Topics>({ circles: () => ['team/7'] })
