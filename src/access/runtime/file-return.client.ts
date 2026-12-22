import { defineNuxtPlugin, useRouter } from 'nuxt/app'

import { dropPendingFile, openPendingFile, type PendingFile, pendingFile } from '../client/file-return.ts'

/* Файл открывается, когда сошлось оба: переход со входа дошёл и ничего не идёт, а страница, на которой он кончился, показана. События
   загрузки Nuxt (`page:loading:*`) для этого не годятся: `<NuxtPage :key>` монтирует прежнюю страницу заново посреди перехода, и она
   шлёт их за него, а за настоящей потом может не прислать вовсе. */
export default defineNuxtPlugin((nuxtApp) => {
  const router = useRouter()
  /* Файл, переход с которым уже дошёл, и показана ли страница, куда он дошёл. */
  let arrived: PendingFile | undefined
  let isShown = false

  /* Идёт ли переход, в том числе ждёт в middleware: публично Nuxt это не отдаёт, а сам узнаёт так же (`isNavigationPending`). */
  // oxlint-disable-next-line no-underscore-dangle -- поле Nuxt
  const isNavigating = (): boolean => nuxtApp._middlewareTo !== undefined

  /* Задачей позже: страница может увести дальше из своего `onMounted`, и тогда ждём ту, куда увела. */
  function openWhenShown(): void {
    if (pendingFile() === undefined) return
    setTimeout(() => {
      if (isShown && arrived === pendingFile() && !isNavigating()) openPendingFile()
    })
  }

  router.afterEach((to, from, failure) => {
    const file = pendingFile()
    if (file === undefined) return
    if (arrived !== file) {
      if (failure) {
        /* Перебит другим переходом — решит тот. Отменён, и другого нет — файла не будет. */
        if (!isNavigating()) dropPendingFile()
        return
      }
      /* Дошёл не тот переход, которым отпустили со входа (на главную или сам вход с этим адресом возврата): человек ушёл в другое
         место, и файл не должен свалиться на него там. */
      const origin = to.redirectedFrom ?? to
      if (origin.path !== '/' && origin.query.redirect !== file.path) {
        dropPendingFile()
        return
      }
      arrived = file
      isShown = false
    } else if (!failure && to.path !== from.path) {
      isShown = false
    }
    openWhenShown()
  })

  /* Показанное до конца перехода — в том числе смонтированное заново — не в счёт: приход на страницу сбрасывает `isShown`. */
  nuxtApp.hook('page:finish', () => {
    isShown = true
    openWhenShown()
  })

  router.onError(dropPendingFile)
  nuxtApp.hook('app:error', dropPendingFile)
})
