import { defineNuxtPlugin, useRouter } from 'nuxt/app'

import { dropPendingFile, openPendingFile, type PendingFile, pendingFile } from '../client/file-return.ts'

/* The file opens when both hold: the navigation from sign-in has arrived and nothing else is in progress,
   and the page it ended on is shown. Nuxt loading events (`page:loading:*`) don't work for this:
   `<NuxtPage :key>` remounts the previous page in the middle of the navigation, and that page sends the
   events on the navigation's behalf, and then may not send any at all for the real page. */
export default defineNuxtPlugin((nuxtApp) => {
  const router = useRouter()
  /* The file whose navigation has already arrived, and whether the page it arrived at is shown. */
  let arrived: PendingFile | undefined
  let isShown = false

  /* Whether a navigation is in progress, including waiting in middleware:
     Nuxt doesn't expose this publicly and checks it the same way (`isNavigationPending`). */
  // oxlint-disable-next-line no-underscore-dangle -- Nuxt field
  const isNavigating = (): boolean => nuxtApp._middlewareTo !== undefined

  /* One task later: the page may navigate further from its `onMounted`, and then we wait for the one it went to. */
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
        /* Superseded by another navigation: that one decides. Cancelled with no other one: there will be no file. */
        if (!isNavigating()) dropPendingFile()
        return
      }
      /* The navigation that arrived is not the one by which the user was let go from sign-in (to the home page or
         sign-in itself with this return path): the user went somewhere else, and the file must not drop on them there. */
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

  /* What was shown before the navigation ended, remounted pages included, doesn't count: arriving at a page resets `isShown`. */
  nuxtApp.hook('page:finish', () => {
    isShown = true
    openWhenShown()
  })

  router.onError(dropPendingFile)
  nuxtApp.hook('app:error', dropPendingFile)
})
