import { afterEach, describe, expect, jest, type Mock, mock, test } from 'bun:test'

import { effectScope, type EffectScope, nextTick } from 'vue'

import { type OtpSignIn, type OtpSignInOptions, useOtpSignIn } from '../../src/sign-in/index.ts'
import { cut, refuse, SEND, type Server, startAuth, VERIFY } from './helpers/auth.ts'

/* Form state against real Better Auth. The same form in a browser, with router and a neighboring tab:
   test/access/app.test.ts. */

const EMAIL = 'user@example.com'

let scope: EffectScope | undefined
afterEach(() => {
  scope?.stop()
  jest.useRealTimers()
})

interface Stand {
  form: OtpSignIn
  server: Server
  onSignedIn: Mock<() => void>
  sends: () => number
  verifies: () => number
}

function open(options: Partial<OtpSignInOptions> = {}): Stand {
  const { client, server } = startAuth()
  const onSignedIn = mock(() => {})
  scope = effectScope()
  const form = scope.run(() =>
    useOtpSignIn({
      send: (email, fetchOptions) => client.emailOtp.sendVerificationOtp({ email, type: 'sign-in' }, fetchOptions),
      verify: (email, otp, fetchOptions) => client.signIn.emailOtp({ email, otp }, fetchOptions),
      onSignedIn,
      ...options,
    }),
  )!
  const sends = () => server.requests.filter((path) => path === SEND).length
  const verifies = () => server.requests.filter((path) => path === VERIFY).length
  return { form, server, onSignedIn, sends, verifies }
}

/** The code step: the address has been submitted. */
async function atCodeStep(stand: Stand, email = EMAIL): Promise<void> {
  stand.form.email.value = email
  await stand.form.submitEmail()
  expect(stand.form.step.value).toBe('code')
}

/** Enter the code and submit it; `code` is the real one or a wrong one. */
async function enter({ form, server }: Stand, kind: 'right' | 'wrong'): Promise<void> {
  const code = server.codes.get(form.email.value)!
  const wrong = code === '111111' ? '222222' : '111111'
  form.code.value = (kind === 'right' ? code : wrong).split('')
  await nextTick()
  await form.submitCode()
}

test('адрес, который не принял сервер, назван ошибкой в адресе, а не сбоем отправки', async () => {
  const { form } = open()
  form.email.value = 'user@example..com'
  await form.submitEmail()
  expect(form.error.value).toBe('Проверьте адрес: в нём ошибка')
  expect(form.step.value).toBe('email')
})

describe('вход', () => {
  test('адрес строчными; после удачного кода форма занята, пока браузер уходит', async () => {
    const stand = open()
    const { form, server, onSignedIn } = stand
    await atCodeStep(stand, '  User@Example.COM ')
    expect(form.email.value).toBe(EMAIL)
    expect(server.codes.has(EMAIL)).toBe(true)
    expect(form.busy.value).toBe(false)

    await enter(stand, 'right')
    expect(onSignedIn).toHaveBeenCalledTimes(1)
    expect(form.busy.value).toBe(true)
    expect(form.error.value).toBeUndefined()

    /* The second call (Enter after the sixth digit) does nothing: the code is already used, and the answer would be a refusal. */
    await form.submitCode()
    await form.resend()
    form.back()
    expect([stand.verifies(), stand.sends()]).toEqual([1, 1])
    expect(form.step.value).toBe('code')
  })

  test('адрес, поправленный пока код отправлялся: вход идёт по тому, куда код ушёл', async () => {
    const stand = open({ cooldownSeconds: 0 })
    const { form, server, onSignedIn } = stand
    form.email.value = EMAIL
    const sending = form.submitEmail()
    form.email.value = 'other@example.com'
    await sending
    expect(form.email.value).toBe(EMAIL)

    /* On the code step too, this attempt's address does not change: a resent code goes to the same one. */
    form.email.value = 'third@example.com'
    await form.resend()
    expect([...server.codes.keys()]).toEqual([EMAIL])
    await enter(stand, 'right')
    expect(onSignedIn).toHaveBeenCalledTimes(1)
  })

  test('отказ отправки оставляет поправленный адрес: следующий код уйдёт на него', async () => {
    const { form, server } = open()
    server.fault = cut
    form.email.value = EMAIL
    const sending = form.submitEmail()
    form.email.value = 'other@example.com'
    await sending
    expect([form.step.value, form.email.value]).toEqual(['email', 'other@example.com'])
  })

  test('пока запрос идёт, второй не уходит', async () => {
    const stand = open()
    await atCodeStep(stand)
    stand.form.code.value = '000000'.split('')
    const first = stand.form.submitCode()
    expect(stand.form.busy.value).toBe(true)
    await stand.form.submitCode()
    await first
    expect(stand.verifies()).toBe(1)
  })

  test('пустой адрес и пустой код никуда не уходят', async () => {
    const { form, server } = open()
    await form.submitEmail()
    await form.submitCode()
    expect(server.requests).toEqual([])
  })

  test('отвергнутый код стирается и красит ячейки — до первой набранной цифры', async () => {
    const stand = open()
    await atCodeStep(stand)
    await enter(stand, 'wrong')
    await nextTick()
    const { form, onSignedIn } = stand
    expect(form.code.value).toEqual([])
    expect(form.isCodeRejected.value).toBe(true)
    expect(form.error.value).toBe('Неверный код')
    expect(form.busy.value).toBe(false)
    expect(onSignedIn).not.toHaveBeenCalled()

    /* `UPinInput` also changes the cells in place. */
    form.code.value[0] = '4'
    await nextTick()
    expect(form.isCodeRejected.value).toBe(false)
    expect(form.error.value).toBeUndefined()
  })

  test('цифровые ячейки — тот же код числами: ведущий ноль цел, стёртая ячейка пуста', async () => {
    const stand = open()
    await atCodeStep(stand)
    const { form } = stand
    form.digits.value = [0, 1, 2, 3, 4, 0]
    expect(form.code.value.join('')).toBe('012340')
    form.digits.value = [0, 1, undefined, 3]
    expect(form.code.value).toEqual(['0', '1', '', '3'])
    expect(form.digits.value).toEqual([0, 1, undefined, 3])

    await enter(stand, 'wrong')
    expect(form.digits.value).toEqual([])
    /* `UPinInput` returns a new array on every digit. */
    form.digits.value = [4]
    await nextTick()
    expect(form.isCodeRejected.value).toBe(false)
  })

  test.each([
    ['обрыв сети', cut, 'Нет связи, попробуйте ещё раз'],
    ['500', refuse(500, ''), 'Не удалось войти'],
    ['503 шлюза', refuse(503, 'no healthy upstream'), 'Сервис недоступен, попробуйте через минуту'],
    ['лимит запросов', refuse(429, { message: 'Too many requests' }), 'Слишком много запросов, попробуйте позже'],
  ])('%s на проверке кода: код цел, форма не занята, и он ещё годен', async (_name, fault, text) => {
    const stand = open()
    await atCodeStep(stand)
    const { form, server } = stand
    server.fault = fault
    await enter(stand, 'right')
    await nextTick()

    expect(form.code.value.join('')).toBe(server.codes.get(EMAIL)!)
    expect(form.isCodeRejected.value).toBe(false)
    expect(form.busy.value).toBe(false)
    expect(form.error.value).toBe(text)
    expect(stand.onSignedIn).not.toHaveBeenCalled()

    server.fault = undefined
    await form.submitCode()
    expect(stand.onSignedIn).toHaveBeenCalledTimes(1)
  })

  test('адрес правят — отказ про прежний гаснет', async () => {
    const { form } = open({ send: () => Promise.reject(new TypeError('Failed to fetch')) })
    form.email.value = EMAIL
    await form.submitEmail()
    expect(form.error.value).toBe('Нет связи, попробуйте ещё раз')
    form.email.value = ` ${EMAIL.toUpperCase()}`
    expect(form.error.value).toBe('Нет связи, попробуйте ещё раз')
    form.email.value = 'other@example.com'
    expect(form.error.value).toBeUndefined()
  })

  test('отказ на шаге адреса: переход не случился, слова сказаны', async () => {
    const { form, server } = open()
    server.fault = cut
    form.email.value = EMAIL
    await form.submitEmail()
    expect(form.step.value).toBe('email')
    expect(form.busy.value).toBe(false)
    expect(form.error.value).toBe('Нет связи, попробуйте ещё раз')
    expect(form.cooldown.value).toBe(0)

    server.fault = undefined
    await form.submitEmail()
    expect(form.step.value).toBe('code')
    expect(form.error.value).toBeUndefined()
  })

  test('свои слова знают действие; `undefined` — слова пакета', async () => {
    const stand = open({
      describe: (failure, step) => (failure.code === 'INVALID_OTP' ? `${step}: свой` : undefined),
      cooldownSeconds: 0,
    })
    await atCodeStep(stand)
    await enter(stand, 'wrong')
    expect(stand.form.error.value).toBe('code: свой')

    stand.server.fault = refuse(400, { code: 'INVALID_OTP' })
    await stand.form.resend()
    expect(stand.form.error.value).toBe('email: свой')

    stand.server.fault = cut
    await stand.form.resend()
    expect(stand.form.error.value).toBe('Нет связи, попробуйте ещё раз')
  })
})

describe('пауза повторной отправки', () => {
  test('своя у каждого адреса и переживает «назад»', async () => {
    jest.useFakeTimers()
    const stand = open()
    const { form } = stand
    await atCodeStep(stand)
    expect(form.cooldown.value).toBe(60)
    await form.resend()
    expect(stand.sends()).toBe(1)

    jest.advanceTimersByTime(10_000)
    expect(form.cooldown.value).toBe(50)
    form.back()
    expect(form.email.value).toBe(EMAIL)
    form.email.value = 'other@example.com'
    expect(form.cooldown.value).toBe(0)
    form.email.value = EMAIL
    expect(form.cooldown.value).toBe(50)

    /* The code for this address is already sent: straight to code entry, without a second request. */
    await form.submitEmail()
    expect([form.step.value, stand.sends()]).toEqual(['code', 1])

    jest.advanceTimersByTime(50_000)
    expect(form.cooldown.value).toBe(0)
    await form.resend()
    expect(stand.sends()).toBe(2)
  })

  test('серверная: код не уходил — вместо перехода к вводу прежний отказ', async () => {
    jest.useFakeTimers()
    const stand = open()
    const { form, server } = stand
    server.fault = refuse(429, { message: 'Too many requests' }, { 'x-retry-after': '86400' })
    form.email.value = EMAIL
    await form.submitEmail()
    expect(form.cooldown.value).toBe(86_400)
    server.fault = undefined

    form.back()
    await form.submitEmail()
    expect([form.step.value, stand.sends()]).toEqual(['email', 1])
    expect(form.error.value).toBe('Слишком много запросов, попробуйте позже')

    jest.advanceTimersByTime(86_400_000)
    await form.submitEmail()
    expect([form.step.value, stand.sends()]).toEqual(['code', 2])
  })

  test('серверная после ушедшего кода: «назад» и тот же адрес открывают ввод кода', async () => {
    jest.useFakeTimers()
    const stand = open()
    const { form, server } = stand
    await atCodeStep(stand)
    jest.advanceTimersByTime(60_000)
    server.fault = refuse(429, { message: 'Too many requests' }, { 'x-retry-after': '30' })
    await form.resend()
    expect(form.cooldown.value).toBe(30)

    form.back()
    await form.submitEmail()
    expect([form.step.value, stand.sends()]).toEqual(['code', 2])
    expect(form.error.value).toBeUndefined()
  })

  test('`cooldownSeconds: 0` — без паузы, и серверной тоже', async () => {
    const stand = open({ cooldownSeconds: 0 })
    const { form, server } = stand
    await atCodeStep(stand)
    expect(form.cooldown.value).toBe(0)
    await form.resend()
    server.fault = refuse(429, {}, { 'x-retry-after': '30' })
    await form.resend()
    expect(form.cooldown.value).toBe(0)
    server.fault = undefined
    await form.resend()
    expect(stand.sends()).toBe(4)
  })

  test('форма закрыта — часы остановлены', async () => {
    jest.useFakeTimers()
    const stand = open()
    await atCodeStep(stand)
    expect(jest.getTimerCount()).toBe(1)
    scope?.stop()
    expect(jest.getTimerCount()).toBe(0)
  })
})

test('продолжить с шага кода: письмо второй раз не уходит, пауза — остаток прежней', async () => {
  const sentTo: string[] = []
  const { form, sends } = open({ onSent: (email) => sentTo.push(email) })
  form.resume(EMAIL, Date.now() - 20_000)
  expect([form.step.value, form.email.value, form.cooldown.value]).toEqual(['code', EMAIL, 40])

  await form.resend()
  form.back()
  await form.submitEmail()
  expect(form.step.value).toBe('code')
  expect([sends(), sentTo]).toEqual([0, []])

  form.back()
  form.resume(EMAIL, Date.now() - 90_000)
  expect(form.cooldown.value).toBe(0)
  await form.resend()
  expect([sends(), sentTo]).toEqual([1, [EMAIL]])
})
