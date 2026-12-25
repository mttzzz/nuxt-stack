export const pages = [
  { path: '/auth/signin', ready: 'input' },
  {
    path: '/orders/[client]',
    ready: 'tbody tr',
    prepare: async ({ signIn }) => {
      await signIn('second')
      return '/orders/second'
    },
  },
]
