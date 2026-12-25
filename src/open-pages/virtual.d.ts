/* Модуль, который пишет setup.ts. */
declare module '#nuxt-stack/open-pages' {
  /** Рендерер самого Nuxt. */
  export const renderer: { fetch: (request: Request) => Promise<Response> }
  /** Адреса `'form'`. */
  export const forms: readonly string[]
  /** Адреса страниц только для вошедших и открытых всем. `undefined` — гостей уводит приложение. */
  export const guests: { closed: RegExp; open: RegExp } | undefined
}
