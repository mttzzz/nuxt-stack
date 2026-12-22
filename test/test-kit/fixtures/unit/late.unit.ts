/* Отказ вне тестов: на уровне файла и после последнего теста. */
import { afterAll, test } from 'bun:test'

afterAll(async () => {
  await fetch('https://late.example.com/').catch(() => {})
})

test('сам тест никуда не ходит', () => {})
