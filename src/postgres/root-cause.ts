/* Обёртки короткие (APIError → DrizzleQueryError → ошибка драйвера), а потолок не даёт зациклиться на циклической `cause`. */
export const CAUSE_DEPTH = 5

/** Причина сбоя для лога — корень цепочки `cause`: сверху стоят обёртки, и текст DrizzleQueryError несёт весь SQL с
 *  параметрами, а настоящая причина (`connect ECONNREFUSED`) — в самом низу. */
export function rootCauseMessage(error: unknown): string {
  let root = error
  for (let depth = 0; depth < CAUSE_DEPTH && root instanceof Error && root.cause instanceof Error; depth += 1) {
    root = root.cause
  }
  return root instanceof Error ? root.message : String(root)
}
