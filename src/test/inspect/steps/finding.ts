/* Находки, которые делает не взгляд на страницу, а действие с ней. */
import type { Finding, Spot } from '../browser/api.ts'
import { steady } from '../keys.ts'
import type { InspectWindow } from '../window.ts'

/** Поле или кнопка повели себя не так. */
export const at = (rule: string, { kind, isShared, name }: Spot, what = ''): Finding => ({
  rule,
  kind,
  isShared,
  where: name,
  what,
})

/** Беда самой страницы, а не элемента на ней. */
export const ofPage = (rule: string, where: string, what = ''): Finding => ({
  rule,
  kind: 'страница',
  isShared: false,
  where,
  what,
})

/** Запрос или слова ошибки: на любой странице это та же причина. */
export const ofRequest = (rule: string, request: string, what = ''): Finding => ({
  rule,
  kind: steady(request),
  isShared: true,
  where: request.slice(0, 80),
  what,
})

/** Адреса, у которых страница спрашивает данные; сессия — не данные. */
export const readsOf = ({ asked }: Pick<InspectWindow, 'asked'>): string[] => [
  ...new Set(
    asked
      .filter((request) => request.startsWith('GET /api/') && !request.startsWith('GET /api/auth/'))
      .map((request) => request.slice('GET '.length).split('?')[0]!),
  ),
]
