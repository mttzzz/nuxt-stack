import { expect, it } from 'bun:test'

import { ofetch } from 'ofetch'

import { describeFailure, timeoutSignal } from '../../src/errors/index.ts'
import { startFaultServer } from '../errors/helpers/fault-server.ts'

/* На этом стоит правило `fetchDeadline` о `timeout`. Покраснело после обновления ofetch — он научился обрывать и тело: уберите правило. */
it('timeout у ofetch кончается на заголовках, а signal обрывает и тело', async () => {
  const server = await startFaultServer({})
  /* Заголовки приходят сразу, тело — никогда. */
  const request = (options: { timeout?: number; signal?: AbortSignal }): Promise<string> =>
    ofetch(`${server.url}/stall`, { retry: 0, ...options }).then(
      () => 'ответ',
      (error: unknown) => describeFailure(error).kind,
    )

  const byTimeout = request({ timeout: 1_000 })
  /* Срок сигнала позже: когда вышел он, `timeout` вышел давно. */
  expect(await request({ signal: timeoutSignal(1_500) })).toBe('timeout')
  expect(Bun.peek.status(byTimeout)).toBe('pending')

  await server.stop()
})
