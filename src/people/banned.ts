/** Заблокирован ли человек сейчас. Вышедший срок плагин `admin` Better Auth снимает сам, при входе. */
export function isBanned({ banned, banExpires }: { banned?: unknown; banExpires?: unknown }): boolean {
  if (banned !== true) return false
  const isTimed = banExpires instanceof Date || typeof banExpires === 'string'
  return !isTimed || new Date(banExpires).getTime() > Date.now()
}
