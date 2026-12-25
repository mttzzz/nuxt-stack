/**
 * The `z.email()` rule that Better Auth validates the address with, verbatim: `zod` itself is not shipped
 * to the browser for it. It must not be looser: a typo would go to the server, and what is said about it
 * depends on the project's hooks («Пользователь не найден»).
 */
export const ADDRESS =
  /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/u
