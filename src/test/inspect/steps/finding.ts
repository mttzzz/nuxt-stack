/* Findings that come not from looking at the page but from acting on it. */
import type { Finding, Spot } from '../browser/api.ts'
import { steady } from '../keys.ts'
import type { InspectWindow } from '../window.ts'

/** A field or a button misbehaved. */
export const at = (rule: string, { kind, isShared, name }: Spot, what = ''): Finding => ({
  rule,
  kind,
  isShared,
  where: name,
  what,
})

/** A fault of the page itself, not of an element on it. */
export const ofPage = (rule: string, where: string, what = ''): Finding => ({
  rule,
  kind: 'страница',
  isShared: false,
  where,
  what,
})

/** A request or an error's wording: on any page it is the same cause. */
export const ofRequest = (rule: string, request: string, what = ''): Finding => ({
  rule,
  kind: steady(request),
  isShared: true,
  where: request.slice(0, 80),
  what,
})

/** URLs the page requests data from; the session is not data. */
export const readsOf = ({ asked }: Pick<InspectWindow, 'asked'>): string[] => [
  ...new Set(
    asked
      .filter((request) => request.startsWith('GET /api/') && !request.startsWith('GET /api/auth/'))
      .map((request) => request.slice('GET '.length).split('?')[0]!),
  ),
]
