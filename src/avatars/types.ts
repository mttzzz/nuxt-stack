/* PICTURES OF PEOPLE: what the server and the tab agree on. No imports: the file goes everywhere. */

/** The sides of the two copies, px. The small one is for circles up to 48 px on a screen of double density. */
export const SMALL = 96
export const LARGE = 512

/** A picture that comes from a browser has been cut there already; more is a mistake. */
export const UPLOAD_MAX_BYTES = 1024 * 1024

export const AVATAR_ROUTE = '/api/avatars'

/* The name of a copy is made of its content: a new picture is a new address, and nothing cached has to be dropped. */
const ADDRESS = /^\/api\/avatars\/(?<hash>[\da-f]{64})\.webp$/u

/** What a project keeps in its own column (`users.image`): the large copy, so that it opens as it is too. */
export const avatarAddress = (hash: string): string => `${AVATAR_ROUTE}/${hash}.webp`

/** The hash of one of our addresses; `undefined` for a picture from elsewhere. */
export const hashOf = (address: string | null | undefined): string | undefined =>
  address ? ADDRESS.exec(address)?.groups?.hash : undefined

/** The address to show at `px` CSS pixels. A picture from elsewhere has one size only. */
export function avatarAt(address: string | null | undefined, px: number): string | undefined {
  const hash = hashOf(address)
  if (hash === undefined) return address || undefined
  return px * 2 <= SMALL ? `${AVATAR_ROUTE}/${hash}-${String(SMALL)}.webp` : avatarAddress(hash)
}

/** The answer of a write: what to show now. `null`: the initials. */
export interface AvatarSaved {
  image: string | null
}
