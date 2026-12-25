import {
  type AbilityKey,
  type PageAbility,
  type PlainAbilityKey,
  type UnavailableKind,
  unavailableKind,
} from '@mttzzz/nuxt-stack/access'
import { can, returnPath, signInRedirect, useSignInReturn, waitForSession } from '@mttzzz/nuxt-stack/access/client'
import { authCall, useOtpSignIn } from '@mttzzz/nuxt-stack/sign-in'
import { h } from 'vue'

import { Can, Cannot } from '#components'
import { authClient } from '~/utils/auth-client'
import { editPartner, movePartner, viewPartner } from '~~/shared/utils/abilities/partners'
import { viewPeople, viewUsers } from '~~/shared/utils/abilities/users'

export const allowed: boolean[] = [
  can(viewUsers),
  can('viewUsers'),
  can(viewPartner),
  can('viewPartner'),
  can(viewPartner, 'p1'),
  can(editPartner, 'p1'),
  can('editPartner', 'p1'),
  can('movePartner', 'p1', 'p2'),
  // @ts-expect-error -- typo in the name
  can('viewUser2'),
  // @ts-expect-error -- the argument is required
  can(editPartner),
  // @ts-expect-error -- the argument is required when the ability is given by name, too
  can('editPartner'),
  // @ts-expect-error -- argument of a different type
  can('ownPartner', 'p1'),
]

/* The menu stores keys as strings; the key of an ability that needs an argument cannot get into it. */
const menu: { ability: PlainAbilityKey }[] = [{ ability: 'viewUsers' }, { ability: 'viewPeople' }]
// @ts-expect-error -- it cannot be checked without a partner
export const wrongMenu: PlainAbilityKey = 'editPartner'
export const visible = menu.filter(({ ability }) => can(ability))
export const byAnyKey = (key: AbilityKey): boolean =>
  // @ts-expect-error -- among arbitrary keys there are also ones that need an argument
  can(key)

export const nodes = [
  h(Can, { ability: viewPeople }),
  h(Can, { ability: 'viewUsers' }),
  h(Cannot, { ability: viewPartner }),
  // @ts-expect-error -- the argument is required, and there is no way to pass it
  h(Can, { ability: editPartner }),
  // @ts-expect-error -- the same for <Cannot>
  h(Cannot, { ability: movePartner }),
  // @ts-expect-error -- typo
  h(Can, { ability: 'viewUzers' }),
  // @ts-expect-error -- without an ability the component checks nothing
  h(Can, {}),
]

definePageMeta({ ability: 'viewUsers' })
definePageMeta({ ability: 'viewPartner' })
definePageMeta({ ability: { name: 'editPartner', params: ['id'] } })
definePageMeta({ ability: { name: 'viewPartner', params: ['id'] } })
definePageMeta({ ability: { name: 'movePartner', params: ['from', 'to'] } })
// @ts-expect-error -- typo
definePageMeta({ ability: 'viewUzers' })
// @ts-expect-error -- typo in the name of an ability with params
definePageMeta({ ability: { name: 'editPartners', params: ['id'] } })
// @ts-expect-error -- the ability needs a partner: without params there is nothing to check
definePageMeta({ ability: 'editPartner' })
// @ts-expect-error -- there are two params
definePageMeta({ ability: { name: 'movePartner', params: ['from'] } })
// @ts-expect-error -- a URL holds only strings
definePageMeta({ ability: { name: 'ownPartner', params: ['id'] } })
// @ts-expect-error -- the ability has no arguments
definePageMeta({ ability: { name: 'viewUsers', params: ['id'] } })

export const byName: PageAbility = 'viewUsers'

definePageMeta({ access: 'public' })
// @ts-expect-error -- there is only one value: a page without `access` is already closed
definePageMeta({ access: 'private' })

/* The Better Auth client fits the sign-in forms as is, and `data` keeps the response type. */
export const form = useOtpSignIn({
  send: (email, options) => authClient.emailOtp.sendVerificationOtp({ email, type: 'sign-in' }, options),
  verify: (email, otp, options) => authClient.signIn.emailOtp({ email, otp }, options),
  onSignedIn: () => openTarget(),
  describe: (failure, step) => (step === 'code' ? failure.code : String(failure.retryAfter)),
})
export async function leave(): Promise<boolean | undefined> {
  const { data, failure } = await authCall(() => authClient.signOut())
  // @ts-expect-error -- without a failure check there may be no response
  void data.success
  return failure === undefined ? data.success : undefined
}

/* Sending via XMLHttpRequest: it bypasses `fetch`, and the project finds out itself whose 503 it is. */
export const uploadFailure = (xhr: XMLHttpRequest): UnavailableKind | undefined =>
  unavailableKind(xhr.status, xhr.response)

/* The address goes into the project's `navigateTo` as is. */
export const middleware = defineNuxtRouteMiddleware(async (to) => {
  const target = await signInRedirect(to, { required: to.meta.layout !== false })
  if (target !== undefined) return navigateTo(...target)
})
export const ownRule = defineNuxtRouteMiddleware(async (to) => {
  const target = await signInRedirect(to)
  if (target !== undefined && to.meta.access !== 'public') return navigateTo(...target)
})
export const busy = ref(false)
export const openTarget: () => Promise<void> = useSignInReturn({ route: useRoute(), navigate: navigateTo, busy })
export const callbackURL: string = returnPath(useRoute().query.redirect)
// @ts-expect-error -- without `busy`, the own sign-in and the watcher would navigate away twice
useSignInReturn({ route: useRoute(), navigate: navigateTo })

/* The endpoint's response type reaches `$fetch` through the wrapper. */
export async function load(): Promise<string> {
  const signedIn: boolean = await waitForSession({ required: true })
  const users = await $fetch('/api/users')
  const me = await $fetch('/api/me', { method: 'POST' })
  // @ts-expect-error -- the endpoint returns no such field
  void users.missing
  const partnerId: string | undefined = me.links[0]?.partnerId
  /* Over the wire a date is a string. */
  return `${users.viewer.trim()} ${users.createdAt.slice(0, 10)} ${String(partnerId)} ${String(signedIn)}`
}
