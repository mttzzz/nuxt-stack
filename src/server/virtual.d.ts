/* Настройки сервера, которые `setup.ts` кладёт в прод-сборку. */
declare module '#nuxt-stack/server' {
  export const idleTimeoutSeconds: number
  export const bodyLimitsMb: Readonly<Record<string, number>>
  /** `undefined` — проект без сокетов: модуль с `crossws` в сборку не импортируется вовсе. */
  /* oxlint-disable-next-line typescript/consistent-type-imports -- обычный импорт по относительному пути здесь запрещён (TS2439) */
  export const sockets: import('./websocket.ts').Sockets | undefined
  /** `undefined` — у проекта нет задач Nitro (`experimental.tasks`). */
  export const startScheduleRunner:
    | ((options: { waitUntil?: ((work: Promise<unknown>) => void) | undefined }) => () => void)
    | undefined
}

declare module '#nitro/virtual/polyfills' {}
