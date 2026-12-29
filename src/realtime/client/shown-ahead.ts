import type { QueryClient } from '@tanstack/vue-query'

/** The screen already shows what the server has not confirmed yet: an answer from before it would take that back. */
export const isShownAhead = (client: QueryClient): boolean =>
  client.isMutating({ predicate: ({ options }) => options.onMutate !== undefined }) > 0
