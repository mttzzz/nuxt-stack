/* ПРЕДЕЛ ПИСЕМ С КОДОМ НА ОДИН АДРЕС. Лимитер Better Auth считает запросы с одного IP и адресата не знает: с многих IP чужой ящик
   заливается письмами от нашего домена, а каждый новый код — ещё попытки его угадать. */

import { createHash } from 'node:crypto'

import { createLogger } from '../sentry/runtime/logger.ts'

const HOUR = 60 * 60
const DAY = 24 * HOUR
/* Больше адресов в памяти не держим: их присылает кто угодно. */
const MAX_WINDOWS = 20_000

const logger = createLogger('code-quota')

/** Что нужно от клиента ioredis. */
export interface QuotaRedis {
  incr: (key: string) => Promise<number>
  expire: (key: string, seconds: number, mode: 'NX') => Promise<number>
  ttl: (key: string) => Promise<number>
}

export interface CodeQuotaOptions {
  perHour?: number
  perDay?: number
  /** Общий счётчик на все поды. Без него каждый под считает сам и после выкатки — заново. `prefix` — своё имя проекта. */
  redis?: { client: () => QuotaRedis; prefix: string }
}

/** Контекст хука `before` Better Auth. */
export interface CodeQuotaContext {
  path?: string
  body?: unknown
  error: (
    status: 'TOO_MANY_REQUESTS',
    body: { message: string; code: string },
    headers: Record<string, string>,
  ) => Error
}

/** Запрос в окно: `undefined` — в пределах, число — через сколько секунд окно откроется заново. */
type Consume = (key: string, seconds: number, max: number) => number | undefined | Promise<number | undefined>

function inMemory(): Consume {
  const windows = new Map<string, { count: number; until: number }>()
  return (key, seconds, max) => {
    const now = Date.now()
    let window = windows.get(key)
    if (window === undefined || window.until <= now) {
      windows.delete(key)
      if (windows.size >= MAX_WINDOWS) windows.delete(windows.keys().next().value!)
      window = { count: 0, until: now + seconds * 1000 }
      windows.set(key, window)
    }
    window.count += 1
    return window.count <= max ? undefined : Math.ceil((window.until - now) / 1000)
  }
}

function inRedis({ client, prefix }: { client: () => QuotaRedis; prefix: string }): Consume {
  return async (key, seconds, max) => {
    const redis = client()
    const name = `${prefix}:code-quota:${key}`
    const count = await redis.incr(name)
    /* `NX`: срок ставится при открытии окна, а если процесс упал между командами — следующим запросом. */
    await redis.expire(name, seconds, 'NX')
    if (count <= max) return undefined
    const left = await redis.ttl(name)
    return left > 0 ? left : seconds
  }
}

function addressOf({ path, body }: CodeQuotaContext): string | undefined {
  if (path !== '/email-otp/send-verification-otp' || typeof body !== 'object' || body === null) return undefined
  /* Письмо уходит только с кодом входа. Запросы других видов закрывали бы вход чужому адресу, не послав ни письма. */
  if (Reflect.get(body, 'type') !== 'sign-in') return undefined
  const email: unknown = Reflect.get(body, 'email')
  return typeof email === 'string' && email !== '' ? email.trim().toLowerCase() : undefined
}

/**
 * Проверка для хука `before` Better Auth; сверх предела бросает 429 с `Retry-After`. В самом `sendVerificationOTP` ей не место: исключение
 * оттуда Better Auth глотает, и отказ стал бы тихим 200. Адрес считается, есть такой пользователь или нет: по отказу этого не узнать.
 */
export function createCodeQuota({ perHour = 10, perDay = 30, redis }: CodeQuotaOptions = {}): (
  context: CodeQuotaContext,
) => Promise<void> {
  const consume = redis === undefined ? inMemory() : inRedis(redis)

  return async (context) => {
    const address = addressOf(context)
    if (address === undefined) return
    const key = createHash('sha256').update(address).digest('hex')
    let retryAfter: number | undefined
    try {
      /* В сутки идёт только то, что прошло часовое окно, то есть сами письма: иначе нетерпеливые нажатия после отказа закрыли бы вход на
         сутки. */
      retryAfter = (await consume(`1h:${key}`, HOUR, perHour)) ?? (await consume(`1d:${key}`, DAY, perDay))
    } catch (error) {
      /* Предел — от злоупотребления, и вход из-за него вставать не должен. */
      logger.info('счётчик кодов недоступен, письмо уходит без предела', error)
      return
    }
    if (retryAfter === undefined) return
    throw context.error(
      'TOO_MANY_REQUESTS',
      { message: 'Слишком много запросов кода для этого адреса, попробуйте позже', code: 'CODE_QUOTA_EXCEEDED' },
      { 'Retry-After': String(retryAfter) },
    )
  }
}
