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
  // @ts-expect-error -- опечатка в имени
  can('viewUser2'),
  // @ts-expect-error -- аргумент обязателен
  can(editPartner),
  // @ts-expect-error -- аргумент обязателен и по имени
  can('editPartner'),
  // @ts-expect-error -- аргумент другого типа
  can('ownPartner', 'p1'),
]

/* Меню хранит ключи строками; ключ способности, которой нужен аргумент, туда не попадёт. */
const menu: { ability: PlainAbilityKey }[] = [{ ability: 'viewUsers' }, { ability: 'viewPeople' }]
// @ts-expect-error -- без партнёра её не проверить
export const wrongMenu: PlainAbilityKey = 'editPartner'
export const visible = menu.filter(({ ability }) => can(ability))
export const byAnyKey = (key: AbilityKey): boolean =>
  // @ts-expect-error -- среди любых ключей есть и такие, которым нужен аргумент
  can(key)

export const nodes = [
  h(Can, { ability: viewPeople }),
  h(Can, { ability: 'viewUsers' }),
  h(Cannot, { ability: viewPartner }),
  // @ts-expect-error -- аргумент обязателен, а передать его нечем
  h(Can, { ability: editPartner }),
  // @ts-expect-error -- то же для <Cannot>
  h(Cannot, { ability: movePartner }),
  // @ts-expect-error -- опечатка
  h(Can, { ability: 'viewUzers' }),
  // @ts-expect-error -- без способности компонент ничего не проверяет
  h(Can, {}),
]

definePageMeta({ ability: 'viewUsers' })
definePageMeta({ ability: 'viewPartner' })
definePageMeta({ ability: { name: 'editPartner', params: ['id'] } })
definePageMeta({ ability: { name: 'viewPartner', params: ['id'] } })
definePageMeta({ ability: { name: 'movePartner', params: ['from', 'to'] } })
// @ts-expect-error -- опечатка
definePageMeta({ ability: 'viewUzers' })
// @ts-expect-error -- опечатка в имени с параметрами
definePageMeta({ ability: { name: 'editPartners', params: ['id'] } })
// @ts-expect-error -- способности нужен партнёр: без params проверять нечего
definePageMeta({ ability: 'editPartner' })
// @ts-expect-error -- параметров два
definePageMeta({ ability: { name: 'movePartner', params: ['from'] } })
// @ts-expect-error -- в адресе только строки
definePageMeta({ ability: { name: 'ownPartner', params: ['id'] } })
// @ts-expect-error -- аргументов у способности нет
definePageMeta({ ability: { name: 'viewUsers', params: ['id'] } })

export const byName: PageAbility = 'viewUsers'

definePageMeta({ access: 'public' })
// @ts-expect-error -- значение одно: страница без `access` и так закрыта
definePageMeta({ access: 'private' })

/* Клиент Better Auth подходит формам входа как есть, а `data` сохраняет тип ответа. */
export const form = useOtpSignIn({
  send: (email, options) => authClient.emailOtp.sendVerificationOtp({ email, type: 'sign-in' }, options),
  verify: (email, otp, options) => authClient.signIn.emailOtp({ email, otp }, options),
  onSignedIn: () => openTarget(),
  describe: (failure, step) => (step === 'code' ? failure.code : String(failure.retryAfter)),
})
export async function leave(): Promise<boolean | undefined> {
  const { data, failure } = await authCall(() => authClient.signOut())
  // @ts-expect-error -- без проверки отказа ответа может не быть
  void data.success
  return failure === undefined ? data.success : undefined
}

/* Отправка через XMLHttpRequest: `fetch` она минует, и чей это 503, проект узнаёт сам. */
export const uploadFailure = (xhr: XMLHttpRequest): UnavailableKind | undefined =>
  unavailableKind(xhr.status, xhr.response)

/* Адрес уходит в `navigateTo` проекта как есть. */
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
// @ts-expect-error -- без `busy` свой вход и наблюдение увели бы дважды
useSignInReturn({ route: useRoute(), navigate: navigateTo })

/* Тип ответа ручки доходит до `$fetch` через обёртку. */
export async function load(): Promise<string> {
  const signedIn: boolean = await waitForSession({ required: true })
  const users = await $fetch('/api/users')
  const me = await $fetch('/api/me', { method: 'POST' })
  // @ts-expect-error -- такого поля ручка не отдаёт
  void users.missing
  const partnerId: string | undefined = me.links[0]?.partnerId
  /* Дата по проводу — строка. */
  return `${users.viewer.trim()} ${users.createdAt.slice(0, 10)} ${String(partnerId)} ${String(signedIn)}`
}
