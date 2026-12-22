import { emailOTPClient } from 'better-auth/client/plugins'
import { createAuthClient } from 'better-auth/vue'

export const authClient = createAuthClient({ plugins: [emailOTPClient()] })
export const useSession = () => authClient.useSession()

/* `ended` придёт и на свой выход: что человек ушёл сам, помнит вкладка. */
let isLeaving = false

export async function signOut(): Promise<void> {
  isLeaving = true
  await authClient.signOut()
}

/** Сам ли человек вышел; отвечает про один выход. */
export function leftByUser(): boolean {
  const answer = isLeaving
  isLeaving = false
  return answer
}
