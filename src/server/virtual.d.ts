/* Server settings that `setup.ts` puts into the production build. */
declare module '#nuxt-stack/server' {
  export const idleTimeoutSeconds: number
  export const bodyLimitsMb: Readonly<Record<string, number>>
  /** `undefined`: a project without sockets; the module with `crossws` is not imported into the build at all. */
  /* oxlint-disable-next-line typescript/consistent-type-imports -- a regular import by relative path is forbidden here (TS2439) */
  export const sockets: import('./websocket.ts').Sockets | undefined
  /** `undefined`: the project has no Nitro tasks (`experimental.tasks`). */
  export const startScheduleRunner:
    | ((options: { waitUntil?: ((work: Promise<unknown>) => void) | undefined }) => () => void)
    | undefined
}

declare module '#nitro/virtual/polyfills' {}
