import { provideAccess } from '@mttzzz/nuxt-stack/access/client'

export default defineNuxtPlugin(() => {
  provideAccess({ session, abilities: {} })
  /* The answer of the server comes after the start. */
  setTimeout(readSession, 50)
  Object.assign(window, {
    sign(who: string) {
      localStorage.setItem('who', who)
      readSession()
    },
  })
})
