import SignInForm from '@mttzzz/nuxt-stack/sign-in/form'

type Props = InstanceType<typeof SignInForm>['$props']

const send = async () => ({ data: {}, error: null })

export const forms: Props[] = [
  { send, verify: send },
  { send, verify: send, title: 'my-app', notice: { text: 'Войдите снова', color: 'warning' }, leave: () => {} },
  // @ts-expect-error -- without `verify` there is no way to log in
  { send },
  // @ts-expect-error -- a notice is not a number
  { send, verify: send, notice: 7 },
]
