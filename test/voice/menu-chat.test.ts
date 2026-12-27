import { describe, expect, test } from 'bun:test'

import { destinationOf, faceOf, feedRows, firstUnread, lastSaid, quoteWords, type Row } from '../../src/voice/chat.ts'
import type { Outgoing } from '../../src/voice/draft.ts'
import type { VoiceMessage, VoiceReply } from '../../src/voice/types.ts'

/* The rules of the chat: the feed out of the topics, the ticks, the quotes and where the words go. */

/** A moment of the local clock: the days of the feed are the person's. */
const at = (day: number, hour: number, minute = 0): string => new Date(2026, 11, day, hour, minute).toISOString()

const reply = (id: number, from: 'person' | 'team', when: string, extra: Partial<VoiceReply> = {}): VoiceReply => ({
  id,
  from,
  text: `reply ${id}`,
  at: when,
  files: [],
  ...extra,
})

const message = (id: number, when: string, extra: Partial<VoiceMessage> = {}): VoiceMessage => ({
  id,
  text: `message ${id}`,
  page: 'Orders',
  state: 'open',
  at: when,
  files: [],
  replies: [],
  ...extra,
})

const outgoing = (id: number, when: string, extra: Partial<Outgoing> = {}): Outgoing => ({
  id,
  at: when,
  text: `going ${id}`,
  files: [],
  after: { message: 0, reply: 0 },
  to: 'new',
  otherwise: 'new',
  about: { page: 'Orders', path: '/orders', context: [] },
  key: `key ${id}`,
  quote: undefined,
  lost: [],
  isKept: true,
  isFailed: false,
  percent: 0,
  error: undefined,
  ...extra,
})

const keys = (rows: readonly Row[]): string[] => rows.map(({ key }) => key)
const bubbleOf = (rows: readonly Row[], key: string) => {
  const found = rows.find((row) => row.key === key)
  if (found?.kind !== 'bubble') throw new Error(`no bubble ${key}`)
  return found
}

describe('the feed', () => {
  test('one that stands in the list already is not drawn twice, though its answer was lost', () => {
    const list = [message(1, at(26, 10), { key: 'key 1', replies: [reply(5, 'person', at(26, 11), { key: 'key 2' })] })]
    const rows = feedRows(
      list,
      [1, 2, 3].map((id) => outgoing(id, at(26, 12), { after: { message: 1, reply: 5 } })),
      undefined,
    )
    expect(keys(rows).filter((key) => !key.startsWith('day'))).toEqual(['m1', 'r5', 'o3'])
  })

  test('every word of every topic stands by time, with a pill for each day', () => {
    const rows = feedRows(
      [
        message(2, at(26, 9), { replies: [reply(11, 'team', at(27, 8))] }),
        message(1, at(24, 10), { replies: [reply(10, 'team', at(26, 10))] }),
      ],
      [],
      undefined,
    )
    expect(keys(rows)).toEqual(['day-2026-12-24', 'm1', 'day-2026-12-26', 'm2', 'r10', 'day-2026-12-27', 'r11'])
  })

  test('«Взяли в работу» stands where the team took it, once for takings with nothing between them', () => {
    const rows = feedRows(
      [
        message(1, at(26, 10), { takenAt: at(26, 12), replies: [reply(10, 'team', at(26, 13))] }),
        message(2, at(26, 11), { takenAt: at(26, 12, 5) }),
      ],
      [],
      undefined,
    )
    expect(rows.map(({ kind }) => kind)).toEqual(['day', 'bubble', 'bubble', 'taken', 'bubble'])
  })

  test('the divider of new replies stands before the first unread one', () => {
    const messages = [
      message(1, at(26, 10), {
        replies: [
          reply(10, 'team', at(26, 11)),
          reply(11, 'team', at(26, 12), { isUnread: true }),
          reply(12, 'team', at(26, 13), { isUnread: true }),
        ],
      }),
    ]
    expect(firstUnread(messages, new Set())).toBe('r11')
    /* One read since the list was does not count. */
    expect(firstUnread(messages, new Set([11]))).toBe('r12')
    expect(keys(feedRows(messages, [], 'r11'))).toEqual(['day-2026-12-26', 'm1', 'r10', 'unread', 'r11', 'r12'])
  })

  test('consecutive bubbles of one side stand together: the first and the last are marked', () => {
    const rows = feedRows(
      [message(1, at(26, 10), { replies: [reply(10, 'team', at(26, 11)), reply(11, 'team', at(26, 12))] })],
      [],
      undefined,
    )
    expect(['m1', 'r10', 'r11'].map((key) => [bubbleOf(rows, key).isFirst, bubbleOf(rows, key).isLast])).toEqual([
      [true, true],
      [true, false],
      [false, true],
    ])
  })

  test('two ticks once the team has taken the message or answered after the word, one before that', () => {
    const rows = feedRows(
      [
        message(1, at(26, 10), {
          replies: [reply(10, 'team', at(26, 11)), reply(11, 'person', at(26, 12))],
        }),
        message(2, at(26, 13), { takenAt: at(26, 14), replies: [reply(12, 'person', at(26, 15))] }),
        message(3, at(26, 16)),
      ],
      [],
      undefined,
    )
    expect(['m1', 'r11', 'm2', 'r12', 'm3'].map((key) => bubbleOf(rows, key).isSeen)).toEqual([
      true,
      false,
      true,
      false,
      false,
    ])
  })

  test('a chosen quote is shown; without one, only an answer under a foreign bubble quotes the words it answers', () => {
    const rows = feedRows(
      [
        message(1, at(26, 10), {
          replies: [reply(10, 'team', at(26, 13)), reply(12, 'person', at(26, 15), { quoted: 0 })],
        }),
        message(2, at(26, 11), { replies: [reply(11, 'team', at(26, 14))] }),
      ],
      [],
      undefined,
    )
    /* Under `m2`, a question of another topic: the words of the person in its own. */
    expect(bubbleOf(rows, 'r10').quote).toEqual({ topic: 1, quoted: 0, side: 'person', words: 'message 1', key: 'm1' })
    expect(bubbleOf(rows, 'r11').quote?.key).toBe('m2')
    expect(bubbleOf(rows, 'r12').quote?.key).toBe('m1')
    /* A new message is no answer: it quotes nothing. */
    expect(bubbleOf(rows, 'm2').quote).toBeUndefined()
  })

  test('what is on its way stands where it was sent: before what the server has written since', () => {
    const rows = feedRows(
      [message(1, at(26, 10), { replies: [reply(10, 'team', at(26, 11)), reply(11, 'team', at(26, 13))] })],
      [
        outgoing(1, at(26, 12), { after: { message: 1, reply: 10 }, to: { topic: 1 } }),
        outgoing(2, at(26, 12, 1), { after: { message: 1, reply: 10 }, to: 'follow' }),
      ],
      undefined,
    )
    expect(keys(rows)).toEqual(['day-2026-12-26', 'm1', 'r10', 'o1', 'o2', 'r11'])
    /* The one that follows is taken to be of the same topic, so no quote hangs on the answer below them. */
    expect(bubbleOf(rows, 'o2').topic).toBe(1)
    expect(bubbleOf(rows, 'r11').quote).toBeUndefined()
  })

  test('what was sent before the list was read stands at the end', () => {
    const rows = feedRows([message(1, at(26, 10))], [outgoing(1, at(26, 9), { after: undefined })], undefined)
    expect(keys(rows)).toEqual(['day-2026-12-26', 'm1', 'o1'])
  })
})

describe('where the words go', () => {
  const HOUR = 3_600_000
  const now = Date.parse(at(27, 12))
  const last = (hoursAgo: number, page = 'Orders', isAsked = false) => ({
    topic: 7,
    page,
    isAsked,
    at: new Date(now - hoursAgo * HOUR).toISOString(),
  })
  const given = { quote: undefined, letter: undefined, isSending: false, last: undefined, page: 'Orders', now }

  test('a quote goes to its message, then a letter, then after what is going', () => {
    const all = { ...given, quote: { topic: 3, quoted: 0 }, letter: 4, isSending: true, last: last(0) }
    expect(destinationOf(all)).toEqual({ topic: 3, quoted: 0 })
    expect(destinationOf({ ...all, quote: undefined })).toEqual({ topic: 4 })
    expect(destinationOf({ ...all, quote: undefined, letter: undefined })).toBe('follow')
  })

  test('a talk of the last hour goes on wherever the person is', () => {
    expect(destinationOf({ ...given, last: last(0.9, 'Documents') })).toEqual({ topic: 7 })
    expect(destinationOf({ ...given, last: last(1.1, 'Documents') })).toBe('new')
  })

  test('one of the last three days goes on about its page only', () => {
    expect(destinationOf({ ...given, last: last(71) })).toEqual({ topic: 7 })
    expect(destinationOf({ ...given, last: last(73) })).toBe('new')
    expect(destinationOf({ ...given, last: last(2, 'Documents') })).toBe('new')
    /* A screen that is no page of the menu matches no topic. */
    expect(destinationOf({ ...given, page: undefined, last: last(2) })).toBe('new')
  })

  test('a word of the team waits for an answer for three days, whatever page the person is on', () => {
    expect(destinationOf({ ...given, last: last(3, 'Documents', true) })).toEqual({ topic: 7 })
    expect(destinationOf({ ...given, last: last(73, 'Documents', true) })).toBe('new')
  })

  test('nothing said yet: a new message', () => {
    expect(destinationOf(given)).toBe('new')
  })

  test('the newest word of either side names the talk', () => {
    expect(
      lastSaid([
        message(1, at(24, 10), { page: 'Documents', replies: [reply(10, 'team', at(26, 10))] }),
        message(2, at(25, 10)),
      ]),
    ).toEqual({ topic: 1, at: at(26, 10), page: 'Documents', isAsked: true })
    /* The person has moved on to another page within the talk, and the news of a fulfilled wish asks nothing. */
    const news = { version: '2026.12.26-1', date: '2026-12-26', title: 'Done' }
    expect(
      lastSaid([
        message(1, at(24, 10), {
          replies: [reply(10, 'person', at(24, 11), { page: 'Contacts' }), reply(11, 'team', at(26, 10), { news })],
        }),
      ]),
    ).toEqual({ topic: 1, at: at(26, 10), page: 'Contacts', isAsked: false })
    expect(lastSaid([])).toBeUndefined()
  })
})

describe('words', () => {
  const file = (type: string, name: string, extra = {}) => ({ id: name, name, type, size: 1, url: '/f', ...extra })

  test('a quote of a bubble without words says what it carries', () => {
    const none = { text: '', files: [], news: undefined }
    expect(quoteWords({ ...none, files: [file('image/png', 'a.png')] })).toBe('Фото')
    expect(quoteWords({ ...none, files: [file('application/pdf', 'act.pdf')] })).toBe('act.pdf')
    expect(
      quoteWords({ ...none, files: [file('audio/webm', 'v.webm', { recording: { seconds: 3, peaks: [] } })] }),
    ).toBe('Голосовое сообщение')
    expect(quoteWords({ ...none, news: { version: '2026.12.26-1', date: '2026-12-26', title: 'Отбор' } })).toBe(
      'Готово: Отбор',
    )
  })

  test('the letter of the round is of the portal, not of the word «Команда»', () => {
    expect(['Команда «плана»', 'Команда портала', 'Поддержка'].map(faceOf)).toEqual(['П', 'П', 'П'])
    expect(faceOf('Команда my-app')).toBe('M')
  })
})
