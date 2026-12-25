import { describe, expect, test } from 'bun:test'

import { createRedisOutageTracker } from '../../src/redis/index.ts'

const MINUTE_MS = 60_000

/* This is what the handshake looks like until the new master is up: TCP is accepted and immediately closed. */
const epipe = (): Error => Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })

describe('createRedisOutageTracker', () => {
  test('смена мастера за секунды — две строки info: обрыв и восстановление', () => {
    const outage = createRedisOutageTracker()

    expect(outage.reconnecting(0)?.level).toBe('info')
    expect([outage.error(epipe(), 50), outage.reconnecting(60), outage.error(epipe(), 1_200)]).toEqual([
      null,
      null,
      null,
    ])
    expect(outage.recovered(2_600)).toEqual({ level: 'info', message: 'соединение с Redis восстановлено через 3 с' })
  })

  test('не вернулся за минуту — одно предупреждение с последней причиной, сколько бы обрыв ни длился', () => {
    const outage = createRedisOutageTracker()
    outage.error(epipe(), 0)
    expect(outage.reconnecting(MINUTE_MS - 1)).toBeNull()

    const refused = Object.assign(new Error('connect ECONNREFUSED 192.0.2.1:6379'), { code: 'ECONNREFUSED' })
    expect(outage.error(refused, MINUTE_MS)).toEqual({
      level: 'warn',
      message: 'нет соединения с Redis 60 с — connect ECONNREFUSED 192.0.2.1:6379',
    })
    expect(outage.reconnecting(MINUTE_MS * 2)).toBeNull()
    expect(outage.error(epipe(), MINUTE_MS * 10)).toBeNull()
  })

  test('восстановление закрывает обрыв: следующий снова начинается с info и снова может предупредить', () => {
    const outage = createRedisOutageTracker()
    outage.error(epipe(), 0)
    outage.error(epipe(), MINUTE_MS)
    outage.recovered(MINUTE_MS + 100)

    expect(outage.error(epipe(), MINUTE_MS * 5)?.level).toBe('info')
    expect(outage.reconnecting(MINUTE_MS * 6)?.level).toBe('warn')
  })

  test('первое подключение — не восстановление', () => {
    expect(createRedisOutageTracker().recovered(0)).toBeNull()
  })

  test('неверный пароль сам не пройдёт: error сразу, и обрывом это не считается', () => {
    const outage = createRedisOutageTracker()

    expect(outage.error(new Error('WRONGPASS invalid username-password pair'), 0)?.level).toBe('error')
    expect(outage.recovered(20)).toBeNull()
  })
})
