/* A failure outside tests: at file level and after the last test. */
import { afterAll, test } from 'bun:test'

afterAll(async () => {
  await fetch('https://late.example.com/').catch(() => {})
})

test('сам тест никуда не ходит', () => {})
