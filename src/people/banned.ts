/** Whether the person is banned now. The Better Auth `admin` plugin lifts an expired term itself, at sign-in. */
export function isBanned({ banned, banExpires }: { banned?: unknown; banExpires?: unknown }): boolean {
  if (banned !== true) return false
  const isTimed = banExpires instanceof Date || typeof banExpires === 'string'
  return !isTimed || new Date(banExpires).getTime() > Date.now()
}
