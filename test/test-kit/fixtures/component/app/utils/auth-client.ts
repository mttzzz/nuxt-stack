/* Клиент входа тяжёлый: компонентный тест не должен тянуть его из обычного `.ts`. */
export const authClient = { getSession: (): null => null }

throw new Error('auth-client загружен')
