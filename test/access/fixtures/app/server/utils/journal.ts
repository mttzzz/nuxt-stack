/** What the background jobs did. */
export const journal: string[] = []
/** Permission for them to start: until it is given, one can see that the response does not wait for them. */
export const { promise: allowed, resolve: allow } = Promise.withResolvers<void>()
