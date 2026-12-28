/* The module that `setup.ts` puts into the server build. */

declare module '#nuxt-stack/realtime/project' {
  /* oxlint-disable-next-line typescript/consistent-type-imports -- a regular import by relative path is forbidden here (TS2439) */
  const realtime: import('./index.ts').Realtime
  export default realtime
}
