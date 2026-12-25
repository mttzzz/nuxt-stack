/* What a killed run leaves behind, under the number this process has got. */
import { mkdirSync, writeFileSync } from 'node:fs'

if (process.env.TEST_WORKER_INDEX === undefined) {
  const directory = `.tmp/inspect/e2e-${process.pid}`
  mkdirSync(directory, { recursive: true })
  writeFileSync(`${directory}/1.jsonl`, `${JSON.stringify({ pages: 5, failures: ['/gone: killed'], seen: [] })}\n`)
}
