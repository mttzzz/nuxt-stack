import { createTransport, type SMTPPoolOptions, type SMTPPoolSentMessageInfo, type Transporter } from 'nodemailer'

export interface Email {
  from: string
  to: string | string[]
  subject: string
  html?: string | undefined
  text?: string | undefined
  /** Отмена: письмо снимается с очереди пула, а соединение зависшей передачи закрывается — иначе она держит сокет до таймаутов
   *  nodemailer (минуты). Ошибка — `code: 'EABORT'`, причина сигнала в `cause`. Что сервер письмо не принял, отмена не
   *  доказывает: повтор может дать второе. */
  signal?: AbortSignal | undefined
}

export interface Mailer {
  /** Отдаёт письмо серверу и возвращает его Message-ID. Бросает на отказе соединения, входа и самого письма. */
  send: (email: Email) => Promise<{ messageId: string }>
  close: () => void
}

/** Почта через один пул соединений. Настройки читает первая отправка, а не вызов: при загрузке модуля runtime-конфига ещё нет. */
export function createMailer(transportOptions: () => SMTPPoolOptions): Mailer {
  let transport: Transporter<SMTPPoolSentMessageInfo, SMTPPoolOptions> | undefined
  return {
    async send(email) {
      transport ??= createTransport({ ...transportOptions(), pool: true, maxConnections: 3 })
      const { messageId } = await transport.sendMail(email)
      return { messageId }
    },
    close() {
      transport?.close()
      transport = undefined
    },
  }
}

function notConfigured(what: string, settings: Record<string, string | undefined>): Error {
  const missing = Object.keys(settings).filter((name) => !settings[name])
  return new Error(`${what} не настроен, не задано: ${missing.join(', ')}`)
}

/** Шлюз внутри кластера: без шифрования и без входа. `port` по умолчанию 587. */
export function gatewayTransport({
  host,
  port,
}: {
  host: string | undefined
  port?: number | string | undefined
}): SMTPPoolOptions {
  if (!host) throw notConfigured('почтовый шлюз', { host })
  /* `ignoreTLS` — иначе nodemailer сам переходит на STARTTLS, если сервер его объявил. */
  return { host, port: Number(port) || 587, secure: false, ignoreTLS: true }
}

/** Настоящий SMTP-сервер: вход по паролю, шифрование с первого байта. `port` по умолчанию 465. `secure: false` — открытое соединение
 *  и STARTTLS, если сервер его предложит. */
export function smtpTransport({
  host,
  port,
  secure = true,
  user,
  password,
}: {
  host: string | undefined
  port?: number | string | undefined
  secure?: boolean | undefined
  user: string | undefined
  password: string | undefined
}): SMTPPoolOptions {
  if (!host || !user || !password) throw notConfigured('SMTP', { host, user, password })
  return { host, port: Number(port) || 465, secure, auth: { user, pass: password } }
}
