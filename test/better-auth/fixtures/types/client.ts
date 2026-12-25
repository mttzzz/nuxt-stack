import { adminClient, customSessionClient, emailOTPClient } from 'better-auth/client/plugins'
import { createAuthClient } from 'better-auth/vue'

import { peoplePolicy, type auth, type SessionUser } from './auth.ts'

const client = createAuthClient({ plugins: [adminClient(), customSessionClient<typeof auth>(), emailOTPClient()] })
const session = client.useSession()

/* `customSession` fields reach the tab with their own types. */
export const permissions: readonly string[] | undefined = session.value.data?.user.permissions
export const partner: string | undefined = session.value.data?.user.partner.id
export const own = (user: SessionUser): string => user.partner.id
// @ts-expect-error -- permissions are a list, not just anything
export const wrong: number | undefined = session.value.data?.user.permissions
// @ts-expect-error -- the session does not return such a field
void session.value.data?.user.missing

export const signIn = (email: string, otp: string) => client.signIn.emailOtp({ email, otp })
export const enter = (userId: string) => client.admin.impersonateUser({ userId })

/* The tab's session fits the rule as is. */
export const canBan = (row: { id: string; role: string | null }): boolean =>
  peoplePolicy.can(session.value.data, row, 'ban')
// @ts-expect-error -- without the role there is no telling whether the person ranks lower
export const blind = (row: { name: string }): boolean => peoplePolicy.can(session.value.data, row, 'ban')
