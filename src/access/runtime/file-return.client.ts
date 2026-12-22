import { defineNuxtPlugin, useRouter } from 'nuxt/app'

import { dropPendingFile, openPendingFile } from '../client/file-return.ts'

export default defineNuxtPlugin((nuxtApp) => {
  let isLoading = false
  nuxtApp.hook('page:loading:start', () => {
    isLoading = true
  })
  nuxtApp.hook('page:loading:end', () => {
    isLoading = false
    /* Задачей позже: страница может увести дальше из своего `onMounted`, и тогда ждём ту, куда увела. */
    setTimeout(() => {
      if (!isLoading) openPendingFile()
    })
  })

  /* Переход не случился или человек ушёл на другой: файл не должен свалиться на случайной странице позже. */
  const router = useRouter()
  let isNavigating = false
  router.beforeEach((to) => {
    /* Новый переход, пока прежний не кончился, и это не перенаправление — человек ушёл. Отмену прежнего роутер сообщит поздно:
       только когда тот дождётся своего чанка. */
    if (isNavigating && !to.redirectedFrom) dropPendingFile()
    isNavigating = true
  })
  router.afterEach((_to, _from, failure) => {
    isNavigating = false
    if (failure) dropPendingFile()
  })
  router.onError(() => {
    isNavigating = false
    dropPendingFile()
  })
  nuxtApp.hook('app:error', dropPendingFile)
})
