import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Names of databases a test is allowed to break: lane ones (`_dev`, `_w<N>`) and test ones. */
export const TEST_DATABASE = /(?:^|_)(?:dev|test|w\d+)$/u

/** `KEY=VALUE` pairs from `.env.test`; empty if there is no file. */
export function readEnvTest(root = process.cwd()): Record<string, string> {
  const file = join(root, '.env.test')
  if (!existsSync(file)) return {}
  const env: Record<string, string> = {}
  for (const raw of readFileSync(file, 'utf8').split('\n')) {
    const line = raw.trim()
    const eq = line.indexOf('=')
    if (line.startsWith('#') || eq <= 0) continue
    env[line.slice(0, eq).trim()] = line.slice(eq + 1).trim()
  }
  return env
}

/**
 * `.env.test` as fallback values for the test preload: the real environment wins. It cannot be the other way round: in a lane pod the
 * Postgres and Redis addresses come from the environment, while the file holds the addresses for running outside it.
 */
export function applyEnvTestFallback(): void {
  for (const [key, value] of Object.entries(readEnvTest())) process.env[key] ??= value
}
