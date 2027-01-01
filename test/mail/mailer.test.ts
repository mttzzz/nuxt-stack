import { afterEach, describe, expect, spyOn, test } from 'bun:test'

import { createMailer, type Email, gatewayTransport, type Mailer, smtpTransport } from '../../src/mail/index.ts'
import { isInside } from '../../src/mail/inside.ts'
import { type FakeSmtp, type FakeSmtpScript, startFakeSmtp } from './helpers/fake-smtp.ts'

/* Real nodemailer against a fake server: which errors it throws and what it does on a signal is decided by
   its version, and the consumers' workers use these codes to tell "retry" from "fail permanently". */

const MAIL: Email = { from: 'app@example.com', to: 'user@example.com', subject: 'Login code', text: '123456' }

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose()
})

function gateway(script?: FakeSmtpScript): { smtp: FakeSmtp; mailer: Mailer } {
  const smtp = startFakeSmtp(script)
  const mailer = createMailer(() => gatewayTransport({ host: '127.0.0.1', port: smtp.port }))
  cleanup.push(() => {
    mailer.close()
    smtp.stop()
  })
  return { smtp, mailer }
}

/* The error's own fields: this is how workers read them. */
async function failureOf(sending: Promise<unknown>): Promise<Record<string, unknown>> {
  const error: unknown = await sending.then(
    () => new Error('отправка обязана была упасть'),
    (failure: unknown) => failure,
  )
  return Object.fromEntries(
    Object.entries(Object.getOwnPropertyDescriptors(error)).map(([key, { value }]) => [key, value]),
  )
}

/* Server and client talk over a socket: we have to wait for an event on the other side. */
async function until(condition: () => boolean): Promise<void> {
  if (condition()) return
  await Bun.sleep(1)
  await until(condition)
}

describe('шлюз внутри кластера', () => {
  test('письмо доходит открытым текстом, даже если сервер предлагает STARTTLS', async () => {
    const { smtp, mailer } = gateway({ extensions: ['STARTTLS', 'AUTH PLAIN'] })

    const { messageId } = await mailer.send({ ...MAIL, to: ['a@example.com', 'b@example.com'] })

    expect(smtp.messages).toHaveLength(1)
    expect(smtp.messages[0]).toMatchObject({ from: 'app@example.com', to: ['a@example.com', 'b@example.com'] })
    expect(smtp.messages[0]?.raw).toContain(`Message-ID: ${messageId}`)
    expect(smtp.commands.filter((line) => /^(?:STARTTLS|AUTH)/u.test(line))).toEqual([])
  })

  test('письма идут по одному соединению', async () => {
    const { smtp, mailer } = gateway()

    await mailer.send(MAIL)
    await mailer.send(MAIL)

    expect([smtp.messages.length, smtp.connections]).toEqual([2, 1])
  })

  test.each([
    ['получателя', { rcpt: '550 No such user' }, { code: 'EENVELOPE', responseCode: 550 }],
    ['письма', { data: () => '451 Try later' }, { code: 'EMESSAGE', responseCode: 451 }],
  ])('отказ %s несёт код ответа сервера', async (_name, script, expected) => {
    expect(await failureOf(gateway(script).mailer.send(MAIL))).toMatchObject(expected)
  })

  test('сервер не слушает — ошибка соединения', async () => {
    const { smtp, mailer } = gateway()
    smtp.stop()

    expect((await failureOf(mailer.send(MAIL))).code).toBe('ESOCKET')
  })
})

describe('отмена по сигналу', () => {
  test('сервер завис на письме: отправка падает с причиной, соединение закрыто, следующее письмо уходит', async () => {
    const { smtp, mailer } = gateway({ data: (number) => (number === 1 ? null : '250 queued') })

    const failure = await failureOf(mailer.send({ ...MAIL, signal: AbortSignal.timeout(50) }))

    expect(failure).toMatchObject({ code: 'EABORT', name: 'AbortError' })
    expect(failure.cause).toHaveProperty('name', 'TimeoutError')
    await until(() => smtp.closed === 1)
    await mailer.send(MAIL)
    expect(smtp.messages).toHaveLength(2)
  })

  test('письмо, ждущее свободного соединения, снимается с очереди', async () => {
    const { smtp, mailer } = gateway({ data: () => null })
    const busy = new AbortController()
    const stuck = Array.from({ length: 3 }, () => failureOf(mailer.send({ ...MAIL, signal: busy.signal })))
    await until(() => smtp.messages.length === 3)

    expect((await failureOf(mailer.send({ ...MAIL, signal: AbortSignal.timeout(20) }))).code).toBe('EABORT')
    expect(smtp.connections).toBe(3)

    busy.abort()
    await Promise.all(stuck)
  })
})

describe('a process that is not deployed', () => {
  /* Where the guard is broken, the letter goes no further than this: no name of these tests is ever looked up. */
  const nowhere = (calls: unknown[]) => ({
    getSocket: (options: { host?: string }, callback: (error: Error) => void) => {
      calls.push(options.host)
      callback(new Error('a connection was asked for'))
    },
  })
  const real = { host: 'smtp.example.com', user: 'robot', password: 'secret' }

  test('hands nothing to a server outside, however it is named, and says so once in the log', async () => {
    const calls: unknown[] = []
    const info = spyOn(console, 'info').mockImplementation(() => {})
    for (const settings of [
      smtpTransport(real),
      gatewayTransport({ host: 'mailer.example.com' }),
      gatewayTransport({ host: '203.0.113.7' }),
      { url: 'smtps://robot:secret@smtp.example.com' },
      { service: 'gmail' },
    ]) {
      const mailer = createMailer(() => ({ ...settings, ...nowhere(calls) }))
      cleanup.push(() => {
        mailer.close()
      })
      await expect(mailer.send(MAIL)).rejects.toThrow('сервер не развёрнут')
    }
    const lines = info.mock.calls.flat().filter((part) => String(part).includes('не развёрнут'))
    info.mockRestore()

    expect(calls).toEqual([])
    expect(lines).toHaveLength(1)
  })

  test('a deployed one hands it over', async () => {
    const calls: unknown[] = []
    const mailer = createMailer(() => ({ ...smtpTransport(real), ...nowhere(calls), maxRequeues: 0 }))
    const before = process.env.SENTRY_DISABLED
    process.env.SENTRY_DISABLED = '0'
    try {
      await expect(mailer.send(MAIL)).rejects.toThrow('a connection was asked for')
    } finally {
      if (before === undefined) delete process.env.SENTRY_DISABLED
      else process.env.SENTRY_DISABLED = before
      mailer.close()
    }

    expect(calls).toEqual(['smtp.example.com'])
  })

  test.each([
    [true, ['localhost', 'mailpit', 'mailer.default.svc', 'mailer.default.svc.cluster.local', 'mailer.test']],
    [true, ['127.0.0.1', '10.1.2.3', '172.31.0.1', '192.168.1.1', '::1', 'fd00::1']],
    [false, ['example.com', 'localhost.example.com', 'svc.example.com', 'mailpit.', '', '134744072']],
    [false, ['8.8.8.8', '172.32.0.1', '2001:db8::1', '::ffff:8.8.8.8']],
  ])('inside %p: %j', (inside, hosts) => {
    expect(hosts.filter((host) => isInside(host) !== inside)).toEqual([])
  })
})

describe('настройки', () => {
  test('SMTP-сервер: вход именем и паролем', async () => {
    const smtp = startFakeSmtp({ extensions: ['AUTH PLAIN'] })
    const mailer = createMailer(() =>
      smtpTransport({ host: '127.0.0.1', port: smtp.port, secure: false, user: 'robot', password: 'secret' }),
    )
    cleanup.push(() => {
      mailer.close()
      smtp.stop()
    })

    await mailer.send(MAIL)

    expect(smtp.commands).toContain(`AUTH PLAIN ${btoa('\0robot\0secret')}`)
    expect(smtp.messages).toHaveLength(1)
  })

  test('без явного выбора сервер ждут на 465 с шифрованием, шлюз — на 587', () => {
    expect(smtpTransport({ host: 'smtp.example.com', user: 'u', password: 'p' })).toMatchObject({
      port: 465,
      secure: true,
    })
    expect(gatewayTransport({ host: 'gateway', port: '' })).toMatchObject({ port: 587, secure: false })
  })

  test('чего не хватает, ошибка называет поимённо — на отправке, а не при загрузке модуля', async () => {
    const mailer = createMailer(() => smtpTransport({ host: 'smtp.example.com', user: '', password: undefined }))

    await expect(mailer.send(MAIL)).rejects.toThrow('SMTP не настроен, не задано: user, password')
    expect(() => gatewayTransport({ host: undefined })).toThrow('не задано: host')
  })
})
