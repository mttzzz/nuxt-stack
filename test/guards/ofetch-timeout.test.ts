import { expect, it } from 'bun:test'

import { createFetch } from 'ofetch'

import { describeFailure, timeoutSignal } from '../../src/errors/index.ts'

/** Answers with the headers at once and never with the body; the signal cuts it, as the browser and Bun do. No network: a busy machine is late with it. */
async function stall(_request: unknown, { signal }: RequestInit = {}): Promise<Response> {
  const body = new ReadableStream({
    start: (controller) => signal?.addEventListener('abort', () => controller.error(signal.reason)),
  })
  return new Response(body, { headers: { 'content-type': 'application/json' } })
}

/* The `fetchDeadline` rule about `timeout` rests on this. If it turned red after an ofetch update,
   ofetch has learned to abort the body too: remove the rule. */
it('timeout у ofetch кончается на заголовках, а signal обрывает и тело', async () => {
  const ofetch = createFetch({ fetch: Object.assign(stall, { preconnect: () => {} }) })
  const request = (options: { timeout?: number; signal?: AbortSignal }): Promise<string> =>
    ofetch('https://example.com', { retry: 0, ...options }).then(
      () => 'ответ',
      (error: unknown) => describeFailure(error).kind,
    )

  const byTimeout = request({ timeout: 50 })
  /* The signal is later: when it goes off, `timeout` is long over. */
  expect(await request({ signal: timeoutSignal(150) })).toBe('timeout')
  /* Not the status: a red run has to say what came instead. */
  expect(Bun.peek(byTimeout)).toBe(byTimeout)
})
