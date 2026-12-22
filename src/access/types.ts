export interface AccessOptions {
  /** Куда уводить со страницы, на которую нет права. Нельзя и туда — страница ошибки 403. По умолчанию она показывается сразу. */
  deniedRedirect?: string
  /** Адреса открытых всем страниц, которым негде поставить `definePageMeta`: их добавил модуль. `'/docs'` — это и `/docs/**` той же
   *  страницы; страницам проекта — `definePageMeta({ access: 'public' })`. */
  publicPages?: string[]
}

/** `definePageMeta({ access })`: открытая всем страница. Без него — только вошедшим. Само поле объявлено в `/access/client`: этот файл
 *  читают и настройки Nuxt, где `nuxt/app` нет. */
export type PageAccess = 'public'
