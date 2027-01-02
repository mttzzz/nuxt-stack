import { provideAccess } from '@mttzzz/nuxt-stack/access/client'

export default defineNuxtPlugin(() => {
  /* `localStorage.account`: the account the person works in, known a moment after the session. */
  const account = ref<string>()
  const readAccount = () => (account.value = localStorage.getItem('account') ?? 'own')
  setTimeout(readAccount, 40)
  provideAccess({ session, abilities: {}, account: () => account.value })
  /* The answer of the server comes after the start. */
  setTimeout(readSession, Number(localStorage.getItem('sessionMs') ?? 50))
  Object.assign(window, {
    move(to: string) {
      localStorage.setItem('account', to)
      readAccount()
    },
    sign(who: string) {
      localStorage.setItem('who', who)
      readSession()
    },
  })
})
