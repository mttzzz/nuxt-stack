/* What the endpoint threw and what reached the `error` hook, where Sentry gets the error from. */
export const thrown: { original?: unknown; seen?: Error } = {}
