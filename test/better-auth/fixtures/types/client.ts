import { adminClient, customSessionClient, emailOTPClient } from 'better-auth/client/plugins'
import { createAuthClient } from 'better-auth/vue'

import { peoplePolicy, type auth, type SessionUser } from './auth.ts'

const client = createAuthClient({ plugins: [adminClient(), customSessionClient<typeof auth>(), emailOTPClient()] })
const session = client.useSession()

/* Поля `customSession` доходят до вкладки со своими типами. */
export const permissions: readonly string[] | undefined = session.value.data?.user.permissions
export const partner: string | undefined = session.value.data?.user.partner.id
export const own = (user: SessionUser): string => user.partner.id
// @ts-expect-error -- права — список, а не что угодно
export const wrong: number | undefined = session.value.data?.user.permissions
// @ts-expect-error -- такого поля сессия не отдаёт
void session.value.data?.user.missing

export const signIn = (email: string, otp: string) => client.signIn.emailOtp({ email, otp })
export const enter = (userId: string) => client.admin.impersonateUser({ userId })

/* Сессия вкладки годится правилу как есть. */
export const canBan = (row: { id: string; role: string | null }): boolean =>
  peoplePolicy.can(session.value.data, row, 'ban')
// @ts-expect-error -- без роли не видно, младше ли человек
export const blind = (row: { name: string }): boolean => peoplePolicy.can(session.value.data, row, 'ban')
