import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Имена баз, которые тесту можно ломать: дорожки (`_dev`, `_w<N>`) и тестовые. */
export const TEST_DATABASE = /(?:^|_)(?:dev|test|w\d+)$/u

/** Пары `KEY=VALUE` из `.env.test`; файла нет — пусто. */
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
 * `.env.test` как запасные значения для прелоада тестов: настоящее окружение выигрывает. Наоборот нельзя — в поде дорожки адреса
 * Postgres и Redis приходят окружением, а в файле лежат адреса для запуска вне её.
 */
export function applyEnvTestFallback(): void {
  for (const [key, value] of Object.entries(readEnvTest())) process.env[key] ??= value
}
