/* A run wakes hundreds of answers in one breath, and until the last of them is written nobody else is heard: a click waits, and so do the
   transactions of other runs, with a connection of the database each. So they go on a few at a time. */
const AT_ONCE = 16
const waiting: (() => void)[] = []

function go(): void {
  for (const next of waiting.splice(0, AT_ONCE)) next()
  if (waiting.length > 0) setImmediate(go)
}

/** Resolves when it is this one's turn. */
export function breathe(): Promise<void> {
  return new Promise((resolve) => {
    waiting.push(resolve)
    if (waiting.length === 1) setImmediate(go)
  })
}
