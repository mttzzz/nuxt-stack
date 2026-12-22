/* Настройка гейта страниц, которую `setup.ts` пишет в сборку. */
declare module '#nuxt-stack/access/config' {
  export const deniedRedirect: string | undefined
}
