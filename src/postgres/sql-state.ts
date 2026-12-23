import { CAUSE_DEPTH } from './root-cause.ts'

/* Без `drizzle-orm`: этим пользуются и обёртки ручек, а у проекта с ними базы может не быть. */

/* Drizzle заворачивает отказ драйвера в DrizzleQueryError, а сверху бывают ещё обёртки: искать надо по всей цепочке `cause`. */
export function someCause(error: unknown, matches: (link: Error) => boolean): boolean {
  let link = error
  for (let depth = 0; depth < CAUSE_DEPTH && link instanceof Error; depth += 1) {
    if (matches(link)) return true
    link = link.cause
  }
  return false
}

export const hasSqlState = (error: unknown, state: string): boolean =>
  someCause(error, (link) => 'code' in link && link.code === state)

/** Текст с символом, которого Postgres не хранит (нулевой байт): `22021` — в тексте, `22P05` — в jsonb. */
export const isUnstorableText = (error: unknown): boolean => hasSqlState(error, '22021') || hasSqlState(error, '22P05')
