/** Что сделали фоновые работы. */
export const journal: string[] = []
/** Разрешение им начаться: до него видно, что ответ их не ждёт. */
export const { promise: allowed, resolve: allow } = Promise.withResolvers<void>()
