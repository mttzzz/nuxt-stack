import { expect, it } from 'bun:test'

import { ofetch } from 'ofetch'

import { describeFailure, timeoutSignal } from '../../src/errors/index.ts'
import { startFaultServer } from '../errors/helpers/fault-server.ts'

/* The `fetchDeadline` rule about `timeout` rests on this. If it turned red after an ofetch update,
   ofetch has learned to abort the body too: remove the rule. */
it('timeout у ofetch кончается на заголовках, а signal обрывает и тело', async () => {
  const server = await startFaultServer({})
  /* The headers arrive immediately, the body never does. */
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
  /* Not the status: a red run has to say what came instead. */
  expect(Bun.peek(byTimeout)).toBe(byTimeout)

  await first.body?.cancel()
  await server.stop()
})
