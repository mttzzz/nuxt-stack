import { emailOTPClient } from 'better-auth/client/plugins'
import { createAuthClient } from 'better-auth/vue'

export const authClient = createAuthClient({ plugins: [emailOTPClient()] })
export const useSession = () => authClient.useSession()

/* `ended` also arrives for one's own sign-out: the tab remembers that the user left on their own. */
let isLeaving = false

export async function signOut(): Promise<void> {
  isLeaving = true
  await authClient.signOut()
}

/** Whether the user signed out on their own; answers for one sign-out. */
export function leftByUser(): boolean {
  const answer = isLeaving
  isLeaving = false
  return answer
}
