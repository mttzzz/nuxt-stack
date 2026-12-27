import { createAuthClient } from 'better-auth/vue'

export const authClient = createAuthClient()

export async function signOut(): Promise<void> {
  await authClient.signOut()
  await navigateTo('/auth/signin')
}
