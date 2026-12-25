/* SIGN-IN BY CODE: Better Auth refusal without exceptions, and the state of a two-step form (address and code). Vue only: the project calls
   the auth client, so the package depends on neither Better Auth nor Nuxt UI. */

import { computed, getCurrentScope, onScopeDispose, reactive, type Ref, ref, watch } from 'vue'

import { createFailureText, describeFailure, type Failure, MalformedResponseError } from '../errors/index.ts'

export interface AuthFailure extends Failure {
  /** Seconds until the server allows a retry: `X-Retry-After` of the Better Auth limiter or `Retry-After` of our own limit. */
  retryAfter?: number
}

export type AuthResult<Data> = { data: Data; failure?: undefined } | { data?: undefined; failure: AuthFailure }

/** Second argument of a Better Auth client call: without it there is no way to learn how long the pause lasts,
 * the client's response has no headers. */
export interface AuthFetchOptions {
  onError: (context: { response: Response }) => void
}

/** What a Better Auth client call returns. */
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

/** A Better Auth client call that does not throw and does not pass off a refusal as success. */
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
    /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- no `error`: `data` is the response, not a refusal's `null` */
    if (!error) return { data: data as AuthData<Answer> }
    /* The client puts the body fields next to the status: this is the refusal body. */
    const failure = describeFailure({ status: error.status, data: error })
    return { failure: { ...failure, ...(retryAfter !== undefined && { retryAfter }) } }
  } catch (cause) {
    /* The client throws only when there is no response, and what it throws depends on the browser: the text is not checked. */
    return { failure: { ...describeFailure(new MalformedResponseError()), cause } }
  }
}

/** What failed: requesting the code (including a resend) or verifying it. */
export type SignInStep = 'email' | 'code'

export interface OtpSignInOptions {
  /** Request a code. Pass `fetchOptions` to the client as the second argument. */
  send: (email: string, fetchOptions: AuthFetchOptions) => PromiseLike<AuthAnswer>
  verify: (email: string, code: string, fetchOptions: AuthFetchOptions) => PromiseLike<AuthAnswer>
  /** Sign-in succeeded: leave the page. Called after the response, not from `onSuccess`: the client re-reads the session only after it. */
  onSignedIn: () => unknown
  /** The code was sent, resends included: save the address and time to continue via `resume` after the tab is unloaded. */
  onSent?: (email: string) => void
  /** Custom wording for a refusal; `undefined` means the package's wording. */
  describe?: (failure: AuthFailure, step: SignInStep) => string | undefined
  /** Pause before resending a code to the same address, seconds; default 60. `0`: no pause, the server one included. */
  cooldownSeconds?: number
}

export interface OtpSignIn {
  step: Readonly<Ref<SignInStep>>
  /** Lowercased on input; at the code step this is the address the code was sent to, and it does not change. */
  email: Ref<string>
  /** One character per cell. */
  code: Ref<string[]>
  /**
   * The same code as numbers: the `v-model` for `UPinInput` with `type="number"`: with it a phone opens
   * the digit keypad, and from a pasted «012 340» only the digits are taken. An empty cell is `undefined`.
   */
  digits: Ref<(number | undefined)[]>
  /** A request is in progress. Stays `true` after a successful sign-in: the page is being left. */
  busy: Readonly<Ref<boolean>>
  /** How many seconds to wait before resending to this address. */
  cooldown: Readonly<Ref<number>>
  error: Readonly<Ref<string | undefined>>
  /** The server rejected the address itself, not the request: a dropped connection, a limit and 5xx are not about it. */
  isEmailRejected: Readonly<Ref<boolean>>
  /** The server rejected the code: the cells are red until the first digit is typed. */
  isCodeRejected: Readonly<Ref<boolean>>
  submitEmail: () => Promise<void>
  submitCode: () => Promise<void>
  resend: () => Promise<void>
  back: () => void
  /** Straight to entering a code already sent to this address: the tab was unloaded while the person was in their mail. */
  resume: (email: string, sentAt: number) => void
}

/* Not a word about where the code was sent: it is not always email. */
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
  /* The Better Auth rate limiter responds in English and without `code`. */
  if (failure.status === 429 && failure.text === undefined) return 'Слишком много запросов, попробуйте позже'
  /* Only a cancellation is left without text, and `authCall` has none. */
  return failureText(failure, { fallback: FALLBACK[step] }) ?? FALLBACK[step]
}

interface Pause {
  until: number
  /** The code never got sent to this address: what to say instead of moving on to code entry. */
  refusal: string | undefined
}

/* After a dropped connection, a timeout, a rate limit or a 5xx, what the user entered is still good. */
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
  /* The user sees exactly what will go to the server: a capital from the phone keyboard must not become a second account. */
  const email = computed({
    get: () => typed.value,
    set: (value: string) => {
      const address = value.trim().toLowerCase()
      if (step.value !== 'email' || address === typed.value) return
      typed.value = address
      /* The rejection was about the previous address. While a request is in flight, leave it: its result is still to come. */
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
  /* Each address has its own cooldown: «назад» does not lift it, and it does not get in the way of another address. */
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
      /* A typed digit is already another attempt. */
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
    /* The cooldown is running and a code has already been sent to this address: it is still valid, no second request is needed. */
    if (paused === undefined && !(await request(address))) return
    /* The field may have been edited while the code was being sent: the address it was sent to is the one verified. */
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
      /* `busy` stays on: the browser is leaving, and a retry with the same, already used code would say «Неверный код». */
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
