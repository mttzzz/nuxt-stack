import { expect, test } from 'bun:test'
import { join } from 'node:path'

import { BOT } from '../sentry/helpers/secrets.ts'

test('необработанная ошибка процесса: одна строка без секретов, хук `error` получает её, процесс живёт', async () => {
  const child = Bun.spawn([process.execPath, join(import.meta.dirname, 'helpers/process-errors.ts')], {
    env: { ...process.env, NODE_ENV: 'production', NO_COLOR: '1' },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [out, errors, code] = await Promise.all([
    Bun.readableStreamToText(child.stdout),
    Bun.readableStreamToText(child.stderr),
    child.exited,
  ])

  expect(out.trim().split('\n')).toEqual(['unhandledRejection: TypeError', 'uncaughtException: RangeError', 'жив'])
  expect(code).toBe(0)
  const lines = errors.trimEnd().split('\n')
  expect(lines).toHaveLength(2)
  expect(lines[0]).toMatch(/^\[unhandledRejection\] TypeError: не ушло.*Unable to connect/u)
  expect(lines[1]).toMatch(
    /^\[uncaughtException\] RangeError: GET https:\/\/api\.example\.com\/a\?api_key=\[Filtered\]/u,
  )
  expect(errors).not.toContain(BOT)
  expect(errors).not.toContain('s3-cr-et')
})
