import { createFailureText } from '@mttzzz/nuxt-stack/errors'
import { createQueryClient } from '@mttzzz/nuxt-stack/query'
import { VueQueryPlugin } from '@tanstack/vue-query'

/* As a portal does: the strip reads this client, and a failed mutation would be a toast. */
export default defineNuxtPlugin(({ vueApp }) => {
  const toast = useToast()
  const failureText = createFailureText()
  const queryClient = createQueryClient({
    staleTime: 0,
    refetchOnReturn: false,
    onWriteFailure: (error) => toast.add({ title: failureText(error, { fallback: 'Не удалось сохранить' }) }),
  })
  vueApp.use(VueQueryPlugin, { queryClient })
})
