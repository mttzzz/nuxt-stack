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

  /* On a busy machine the headers must not be late: once they have come here, they come at once to the next request. */
  const first = await fetch(`${server.url}/stall`)
  const byTimeout = request({ timeout: 2_000 })
  /* The signal is later: when it goes off, `timeout` is long over. */
  expect(await request({ signal: timeoutSignal(2_500) })).toBe('timeout')
  expect(Bun.peek.status(byTimeout)).toBe('pending')

  await first.body?.cancel()
  await server.stop()
})
