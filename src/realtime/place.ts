/* HAS WHAT WAS PUSHED SEEN WHAT A MARK SPEAKS OF? Numbers of transactions are given at the first write and not at the commit: a run that has
   seen the 105th may not have seen the 103rd, still open then. So a mark names its transactions, a push the snapshot it was read in, and
   the question is of visibility. Both begin with the start of the server: after a failover or a restore the numbers are of others. */

/** Of a mark, `<server>:103,105`, or `<server>:<105` when there are too many to name; of a push, `<server>:<pg_snapshot>`. */
export function covers(seen: string, place: string): boolean {
  try {
    const [server, asked = ''] = place.split(':')
    const [own, low, high, open = ''] = seen.split(':')
    if (server !== own || asked === '') return false
    const [xmin, xmax] = [BigInt(low!), BigInt(high!)]
    if (asked.startsWith('<')) return BigInt(asked.slice(1)) < xmin
    const running = new Set(open.split(','))
    return asked.split(',').every((tx) => {
      const number = BigInt(tx)
      return number < xmin || (number < xmax && !running.has(tx))
    })
  } catch {
    /* No place at all, or of another version. */
    return false
  }
}
