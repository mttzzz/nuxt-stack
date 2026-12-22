import type { Socket } from 'bun'

/* SMTP-сервер ровно с тем протоколом, который нужен настоящему nodemailer, и с поведением, которым управляет тест. */

export interface FakeSmtpScript {
  /** Возможности в ответе на EHLO: `STARTTLS`, `AUTH PLAIN`. */
  extensions?: string[]
  /** Ответ на RCPT TO; по умолчанию согласие. */
  rcpt?: string
  /** Ответ на конец письма по его номеру (с единицы); `null` — молчит, как зависший сервер. */
  data?: (number: number) => string | null
}

export interface FakeSmtp {
  port: number
  /** Письма, дошедшие до конца DATA, — ответил им сервер или нет. */
  messages: { from: string; to: string[]; raw: string }[]
  /** Команды клиента по порядку, без тел писем. */
  commands: string[]
  connections: number
  closed: number
  stop: () => void
}

interface Session {
  buffer: string
  inData: boolean
  from: string
  to: string[]
}

const DATA_END = '\r\n.\r\n'
const addressOf = (line: string): string => /<(?<address>[^>]*)>/u.exec(line)?.groups?.address ?? ''

export function startFakeSmtp({ extensions = [], rcpt = '250 OK', data = () => '250 queued' }: FakeSmtpScript = {}) {
  const smtp: FakeSmtp = { port: 0, messages: [], commands: [], connections: 0, closed: 0, stop: () => {} }

  function answer(socket: Socket<Session>, line: string): void {
    const session = socket.data
    smtp.commands.push(line)
    const reply = (text: string): void => {
      socket.write(`${text}\r\n`)
    }
    const verb = line.split(/[ :]/u, 1)[0]?.toUpperCase()
    if (verb === 'EHLO') {
      const lines = ['fake', ...extensions, '8BITMIME']
      reply(lines.map((text, index) => `250${index === lines.length - 1 ? ' ' : '-'}${text}`).join('\r\n'))
    } else if (verb === 'MAIL') {
      Object.assign(session, { from: addressOf(line), to: [] })
      reply('250 OK')
    } else if (verb === 'RCPT') {
      if (rcpt.startsWith('2')) session.to.push(addressOf(line))
      reply(rcpt)
    } else if (verb === 'DATA') {
      session.inData = true
      reply('354 go ahead')
    } else if (verb === 'QUIT') {
      reply('221 bye')
      socket.end()
    } else {
      reply(verb === 'AUTH' ? '235 ok' : '250 OK')
    }
  }

  const listener = Bun.listen<Session>({
    hostname: '127.0.0.1',
    port: 0,
    socket: {
      open(socket) {
        smtp.connections += 1
        socket.data = { buffer: '', inData: false, from: '', to: [] }
        socket.write('220 fake ESMTP\r\n')
      },
      close() {
        smtp.closed += 1
      },
      data(socket, chunk) {
        const session = socket.data
        session.buffer += chunk.toString('latin1')
        for (;;) {
          const separator = session.inData ? DATA_END : '\r\n'
          const end = session.buffer.indexOf(separator)
          if (end < 0) return
          const part = session.buffer.slice(0, end)
          session.buffer = session.buffer.slice(end + separator.length)
          if (!session.inData) {
            answer(socket, part)
            continue
          }
          session.inData = false
          smtp.messages.push({ from: session.from, to: session.to, raw: part })
          const verdict = data(smtp.messages.length)
          if (verdict !== null) socket.write(`${verdict}\r\n`)
        }
      },
    },
  })
  smtp.port = listener.port
  smtp.stop = () => {
    listener.stop(true)
  }
  return smtp
}
