/* Modules that `setup.ts` puts into the server build. */

declare module '#nuxt-stack/telegram/project' {
  /* oxlint-disable-next-line typescript/consistent-type-imports -- a regular import by relative path is forbidden here (TS2439) */
  const telegram: import('./index.ts').TelegramLink
  export default telegram
}
