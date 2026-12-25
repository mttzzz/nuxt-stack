/* Page gate setting that `setup.ts` writes into the build. */
declare module '#nuxt-stack/access/config' {
  export const deniedRedirect: string | undefined
}
