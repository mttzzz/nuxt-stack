/* The auth client is heavy: a component test must not pull it in from a plain `.ts`. */
export const authClient = { getSession: (): null => null }

throw new Error('auth-client загружен')
