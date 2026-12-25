import { createTransport, type SMTPPoolOptions, type SMTPPoolSentMessageInfo, type Transporter } from 'nodemailer'

export interface Email {
  from: string
  to: string | string[]
  subject: string
  html?: string | undefined
  text?: string | undefined
  /** Cancellation: the email is removed from the pool queue, and the connection of a hung transfer is closed; otherwise it
   *  holds the socket until the nodemailer timeouts (minutes). The error is `code: 'EABORT'`, the signal's reason is in
   *  `cause`. Cancellation does not prove that the server did not accept the email: a retry may produce a second one. */
  signal?: AbortSignal | undefined
}

export interface Mailer {
  /** Hands the email to the server and returns its Message-ID. Throws if the connection, login or the email itself is rejected. */
  send: (email: Email) => Promise<{ messageId: string }>
  close: () => void
}

/** Mail over a single connection pool. Settings are read by the first send, not by the call:
 * at module load there is no runtime config yet. */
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

/** In-cluster gateway: no encryption and no login. `port` defaults to 587. */
export function gatewayTransport({
  host,
  port,
}: {
  host: string | undefined
  port?: number | string | undefined
}): SMTPPoolOptions {
  if (!host) throw notConfigured('почтовый шлюз', { host })
  /* `ignoreTLS`: otherwise nodemailer switches to STARTTLS on its own if the server advertises it. */
  return { host, port: Number(port) || 587, secure: false, ignoreTLS: true }
}

/** A real SMTP server: password login, encryption from the first byte. `port` defaults to 465. `secure: false` means a plain
 *  connection, and STARTTLS if the server offers it. */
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
