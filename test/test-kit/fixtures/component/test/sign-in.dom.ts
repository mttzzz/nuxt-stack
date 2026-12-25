/* The package's sign-in page: it gets the Nuxt runtime from `nuxt/app`, and reaches the code cells through a
   library component's ref. */
import { expect, test } from 'bun:test'

import { provideAccess } from '@mttzzz/nuxt-stack/access/client'
import SignInForm from '@mttzzz/nuxt-stack/sign-in/form'
import { mockNuxtRuntime } from '@mttzzz/nuxt-stack/test/component'
import { createApp, defineComponent, h, ref } from 'vue'

async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 5000
  while (!done()) {
    if (Date.now() > deadline) throw new Error('не дождались')
    await Bun.sleep(5)
  }
}

test('курсор в первой ячейке по нажатию «Получить код» и после неверного кода, верный уводит со страницы', async () => {
  const log: string[] = []
  mockNuxtRuntime({
    useRoute: () => ({ query: { redirect: '/orders' } }),
    navigateTo: (to: string) => log.push(`переход ${to}`),
  })
  provideAccess({
    session: ref({ data: null, error: null, isPending: false, isRefetching: false, refetch: async () => {} }),
    abilities: {},
  })

  let typeCode: (digits: number[]) => void = () => {}
  const PinInput = defineComponent({
    emits: ['update:modelValue', 'complete'],
    setup(_props, { emit, expose }) {
      expose({ inputsRef: [{ $el: { focus: () => log.push('курсор в первой ячейке') } }] })
      typeCode = (digits) => {
        emit('update:modelValue', digits)
        emit('complete', digits)
      }
      return () => h('b', { id: 'pin' })
    },
  })
  const Input = defineComponent({
    emits: ['update:modelValue'],
    setup(_props, { emit }) {
      emit('update:modelValue', 'user@example.com')
      return () => h('input')
    },
  })

  let refusal: { status: number; code: string } | null = { status: 400, code: 'INVALID_OTP' }
  const host = document.createElement('div')
  const app = createApp(SignInForm, {
    send: async () => ({ data: {}, error: null }),
    verify: async () => ({ data: refusal ? null : {}, error: refusal }),
  })
  app.component('UInput', Input)
  app.component('UPinInput', PinInput)
  app.mount(host)

  host.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }))
  /* Once on the press and once more after the response: while the email was being sent, the user
     could have clicked elsewhere. */
  await until(() => log.length === 2)
  typeCode([1, 1, 1, 1, 1, 1])
  await until(() => log.length === 3)
  refusal = null
  typeCode([1, 2, 3, 4, 5, 6])
  await until(() => log.length === 4)
  expect(log).toEqual([...Array<string>(3).fill('курсор в первой ячейке'), 'переход /orders'])
  app.unmount()
})
