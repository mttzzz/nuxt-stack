/* A portal in a loop, a process of its own: otherwise the test would measure itself. On `SIGTERM` prints the statuses it has met. */

const [gate, key] = process.argv.slice(2)
const statuses: Record<number, number> = {}
const body = JSON.stringify({
  messages: Array.from({ length: 100 }, (_, at) => ({ to: [`user/${at}`], frame: { t: 'x', d: 'y'.repeat(200) } })),
})

process.on('SIGTERM', () => {
  console.log(JSON.stringify(statuses))
  process.exit(0)
})

async function loop(): Promise<never> {
  for (;;) {
    const { status } = await fetch(`${gate!}/v1/publish`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key!}` },
      body,
    })
    statuses[status] = (statuses[status] ?? 0) + 1
  }
}
await Promise.all(Array.from({ length: 10 }, loop))
