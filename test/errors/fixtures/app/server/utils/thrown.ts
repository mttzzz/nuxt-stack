/* Что бросила ручка и что дошло до хука `error`, откуда ошибку берёт Sentry. */
export const thrown: { original?: unknown; seen?: Error } = {}
