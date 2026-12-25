/* ВХОД ПО КОДУ: отказ Better Auth без исключений и состояние формы из двух шагов — адрес и код. Только Vue: клиент входа зовёт проект,
   поэтому пакет не зависит ни от Better Auth, ни от Nuxt UI. */

import { computed, getCurrentScope, onScopeDispose, reactive, type Ref, ref, watch } from 'vue'

import { createFailureText, describeFailure, type Failure, MalformedResponseError } from '../errors/index.ts'

export interface AuthFailure extends Failure {
  /** Через сколько секунд сервер разрешит повтор: `X-Retry-After` лимитера Better Auth или `Retry-After` своего лимита. */
  retryAfter?: number
}

export type AuthResult<Data> = { data: Data; failure?: undefined } | { data?: undefined; failure: AuthFailure }

/** Вторым аргументом вызова клиента Better Auth: без него не узнать срок паузы, заголовков в ответе клиента нет. */
export interface AuthFetchOptions {
  onError: (context: { response: Response }) => void
}

/** Что отвечает вызов клиента Better Auth. */
export interface AuthAnswer {
  data: unknown
  error: { status: number } | null
}

type AuthData<Answer> = Answer extends { data: infer Data; error: infer Refusal }
  ? null extends Refusal
    ? Data
    : never
  : never

function retryAfterOf({ headers }: Response): number | undefined {
  const seconds = Number(headers.get('x-retry-after') ?? headers.get('retry-after'))
  return seconds > 0 ? seconds : undefined
}

/** Вызов клиента Better Auth, который не бросает и не выдаёт отказ за успех. */
export async function authCall<Answer extends AuthAnswer>(
  call: (fetchOptions: AuthFetchOptions) => PromiseLike<Answer>,
): Promise<AuthResult<AuthData<Answer>>> {
  let retryAfter: number | undefined
  try {
    const { data, error } = await call({
      onError: ({ response }) => {
        retryAfter = retryAfterOf(response)
      },
    })
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- без `error` в `data` лежит ответ, а не `null` отказа */
    if (!error) return { data: data as AuthData<Answer> }
    /* Поля тела клиент кладёт рядом со статусом: это и есть тело отказа. */
    const failure = describeFailure({ status: error.status, data: error })
    return { failure: { ...failure, ...(retryAfter !== undefined && { retryAfter }) } }
  } catch (cause) {
    /* Клиент бросает, только когда ответа нет, а что именно — зависит от браузера: текст не сверяется. */
    return { failure: { ...describeFailure(new MalformedResponseError()), cause } }
  }
}

/** Что не получилось: запрос кода (и повторный) или его проверка. */
export type SignInStep = 'email' | 'code'

export interface OtpSignInOptions {
  /** Запросить код. `fetchOptions` передают клиенту вторым аргументом. */
  send: (email: string, fetchOptions: AuthFetchOptions) => PromiseLike<AuthAnswer>
  verify: (email: string, code: string, fetchOptions: AuthFetchOptions) => PromiseLike<AuthAnswer>
  /** Вход удался: уйти со страницы. Зовётся после ответа, а не из `onSuccess`: сессию клиент перечитывает только вслед за ним. */
  onSignedIn: () => unknown
  /** Код ушёл, в том числе повторный: запомните адрес и время, чтобы после выгрузки вкладки продолжить через `resume`. */
  onSent?: (email: string) => void
  /** Свои слова об отказе; `undefined` — слова пакета. */
  describe?: (failure: AuthFailure, step: SignInStep) => string | undefined
  /** Пауза перед повторной отправкой кода на тот же адрес, секунд; по умолчанию 60. `0` — без паузы, и серверной тоже. */
  cooldownSeconds?: number
}

export interface OtpSignIn {
  step: Readonly<Ref<SignInStep>>
  /** Приводится к строчным при вводе; на шаге кода это адрес, на который ушёл код, и он не меняется. */
  email: Ref<string>
  /** По символу на ячейку. */
  code: Ref<string[]>
  /**
   * Тот же код числами — `v-model` для `UPinInput` с `type="number"`: с ним на телефоне открываются цифры, а из вставленного «012 340»
   * берутся только они. Пустая ячейка — `undefined`.
   */
  digits: Ref<(number | undefined)[]>
  /** Идёт запрос. После удачного входа остаётся `true`: страницу покидают. */
  busy: Readonly<Ref<boolean>>
  /** Сколько секунд ждать повторной отправки на этот адрес. */
  cooldown: Readonly<Ref<number>>
  error: Readonly<Ref<string | undefined>>
  /** Сервер отверг сам адрес, а не запрос: обрыв, лимит и 5xx — не про него. */
  isEmailRejected: Readonly<Ref<boolean>>
  /** Сервер отверг код: ячейки красные до первой набранной цифры. */
  isCodeRejected: Readonly<Ref<boolean>>
  submitEmail: () => Promise<void>
  submitCode: () => Promise<void>
  resend: () => Promise<void>
  back: () => void
  /** Сразу к вводу кода, который уже ушёл на этот адрес: вкладку выгрузили, пока человек был в почте. */
  resume: (email: string, sentAt: number) => void
}

/* Ни слова о том, куда ушёл код: это не всегда почта. */
const failureText = createFailureText({
  codes: {
    INVALID_EMAIL: 'Проверьте адрес: в нём ошибка',
    INVALID_OTP: 'Неверный код',
    OTP_EXPIRED: 'Код истёк, запросите новый',
    TOO_MANY_ATTEMPTS: 'Слишком много попыток, запросите новый код',
    BANNED_USER: 'Пользователь деактивирован',
  },
})
const FALLBACK: Record<SignInStep, string> = { email: 'Не удалось отправить код', code: 'Не удалось войти' }

function defaultText(failure: AuthFailure, step: SignInStep): string {
  /* Лимитер Better Auth отвечает по-английски и без `code`. */
  if (failure.status === 429 && failure.text === undefined) return 'Слишком много запросов, попробуйте позже'
  /* Без текста остаётся только отмена, а у `authCall` её нет. */
  return failureText(failure, { fallback: FALLBACK[step] }) ?? FALLBACK[step]
}

interface Pause {
  until: number
  /** Код на этот адрес так и не ушёл: что сказать вместо перехода к вводу кода. */
  refusal: string | undefined
}

/* После обрыва, срока, лимита и 5xx то, что ввёл человек, ещё годно. */
const isInputRejected = ({ status = 0 }: AuthFailure): boolean => status >= 400 && status < 500 && status !== 429

export function useOtpSignIn({
  send,
  verify,
  onSignedIn,
  onSent,
  describe,
  cooldownSeconds = 60,
}: OtpSignInOptions): OtpSignIn {
  const step = ref<SignInStep>('email')
  const typed = ref('')
  const busy = ref(false)
  /* Человек видит ровно то, что уйдёт серверу: заглавная от клавиатуры телефона не должна стать второй учётной записью. */
  const email = computed({
    get: () => typed.value,
    set: (value: string) => {
      const address = value.trim().toLowerCase()
      if (step.value !== 'email' || address === typed.value) return
      typed.value = address
      /* Отказ был про прежний адрес. Пока запрос в пути, не трогаем: его итог ещё впереди. */
      if (!busy.value) clearRefusal()
    },
  })
  const code = ref<string[]>([])
  const digits = computed({
    get: () => code.value.map((cell) => (cell === '' ? undefined : Number(cell))),
    set: (cells: (number | undefined)[]) => {
      code.value = cells.map((cell) => (cell === undefined ? '' : String(cell)))
    },
  })
  const error = ref<string>()
  const isEmailRejected = ref(false)
  const isCodeRejected = ref(false)

  const sent = new Set<string>()
  /* Пауза — своя у каждого адреса: «назад» её не снимает, а другому адресу она не мешает. */
  const pauses = reactive(new Map<string, Pause>())
  const now = ref(Date.now())
  let ticking: ReturnType<typeof setInterval> | undefined

  const secondsLeft = (address: string): number =>
    Math.max(0, Math.ceil(((pauses.get(address)?.until ?? 0) - now.value) / 1000))

  function stop(): void {
    clearInterval(ticking)
    ticking = undefined
  }
  function tick(): void {
    now.value = Date.now()
    if ([...pauses.values()].every(({ until }) => until <= now.value)) stop()
  }
  if (getCurrentScope()) onScopeDispose(stop)

  function pause(address: string, seconds: number, refusal?: string): void {
    if (cooldownSeconds === 0) return
    now.value = Date.now()
    pauses.set(address, { until: now.value + seconds * 1000, refusal })
    ticking ??= setInterval(tick, 1000)
  }

  function clearRefusal(): void {
    error.value = undefined
    isEmailRejected.value = false
    isCodeRejected.value = false
  }
  watch(
    code,
    (cells) => {
      /* Набранная цифра — уже другая попытка. */
      if (cells.join('') !== '') clearRefusal()
    },
    { deep: true },
  )

  async function request(address: string): Promise<boolean> {
    busy.value = true
    clearRefusal()
    const { failure } = await authCall((fetchOptions) => send(address, fetchOptions))
    busy.value = false
    if (failure === undefined) {
      sent.add(address)
      pause(address, cooldownSeconds)
      onSent?.(address)
      return true
    }
    isEmailRejected.value = isInputRejected(failure)
    error.value = describe?.(failure, 'email') ?? defaultText(failure, 'email')
    if (failure.retryAfter !== undefined)
      pause(address, failure.retryAfter, sent.has(address) ? undefined : error.value)
    return false
  }

  async function submitEmail(): Promise<void> {
    const address = email.value
    if (busy.value || address === '') return
    now.value = Date.now()
    const paused = secondsLeft(address) > 0 ? pauses.get(address) : undefined
    if (paused?.refusal !== undefined) {
      error.value = paused.refusal
      return
    }
    /* Пауза идёт, а код на этот адрес уже уходил: он ещё годен, и второй запрос не нужен. */
    if (paused === undefined && !(await request(address))) return
    /* Пока код шёл, поле могли поправить: проверяют тот адрес, на который он ушёл. */
    typed.value = address
    clearRefusal()
    step.value = 'code'
  }

  async function submitCode(): Promise<void> {
    const value = code.value.join('')
    if (busy.value || value === '') return
    busy.value = true
    clearRefusal()
    const { failure } = await authCall((fetchOptions) => verify(email.value, value, fetchOptions))
    if (failure === undefined) {
      /* `busy` не гаснет: браузер уходит, а повтор с тем же, уже потраченным кодом сказал бы «Неверный код». */
      await onSignedIn()
      return
    }
    busy.value = false
    if (isInputRejected(failure)) {
      code.value = []
      isCodeRejected.value = true
    }
    error.value = describe?.(failure, 'code') ?? defaultText(failure, 'code')
  }

  async function resend(): Promise<void> {
    now.value = Date.now()
    if (busy.value || secondsLeft(email.value) > 0) return
    await request(email.value)
  }

  function back(): void {
    if (busy.value) return
    step.value = 'email'
    code.value = []
    clearRefusal()
  }

  function resume(address: string, sentAt: number): void {
    if (busy.value || step.value !== 'email') return
    typed.value = address
    sent.add(address)
    pause(address, cooldownSeconds - (Date.now() - sentAt) / 1000)
    step.value = 'code'
  }

  return {
    step,
    email,
    code,
    digits,
    busy,
    cooldown: computed(() => secondsLeft(email.value)),
    error,
    isEmailRejected,
    isCodeRejected,
    submitEmail,
    submitCode,
    resend,
    back,
    resume,
  }
}
