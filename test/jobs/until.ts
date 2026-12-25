/** Waits until `read` returns a value: a database row has no signal of its own. */
export async function until<T>(
  what: string,
  read: () => Promise<T | undefined>,
  deadline = Date.now() + 25_000,
): Promise<T> {
  const value = await read()
  if (value !== undefined) return value
  if (Date.now() > deadline) throw new Error(`не дождались: ${what}`)
  await Bun.sleep(50)
  return until(what, read, deadline)
}
