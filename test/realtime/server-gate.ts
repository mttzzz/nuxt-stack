import type { GateCalls } from '../../src/realtime/protocol.ts'

/* A gate that fails as the test says: silence, a refusal, a restart. What it does with a message is proven with the real one
   (server-app.test.ts). */

/** `strict`: one message of the topic `wrong` is enough to refuse the call. */
export type GateMood = 'up' | 'silent' | 'strict' | number | ((message: GateMessage) => boolean | number)
/** A function answers for each message whether it is written, or with what status the call is refused. */
export interface GateMessage {
  to: string[]
  frame: { t: string }
  key?: string
}

export interface GateRequest {
  call: keyof GateCalls
  key: string | null
  body: any
}

export function startFakeGate() {
  const requests: GateRequest[] = []
  const state = { mood: 'up' as GateMood }
  const server = Bun.serve({
    port: 0,
    idleTimeout: 0,
    async fetch(request) {
      const call = new URL(request.url).pathname.replace('/v1/', '') as keyof GateCalls
      const body = (await request.json()) as { messages?: GateMessage[] }
      requests.push({ call, key: request.headers.get('authorization'), body })
      const { mood } = state
      if (mood === 'silent') return new Promise<Response>(() => {})
      if (mood === 'strict' && JSON.stringify(body).includes('"wrong"')) {
        return Response.json({ message: 'такой темы быть не может' }, { status: 422 })
      }
      if (typeof mood === 'number') return Response.json({ message: 'не принято' }, { status: mood })
      if (typeof mood === 'function' && call === 'publish') {
        const answers = body.messages!.map((message) => mood(message))
        const refusal = answers.find((answer) => typeof answer === 'number')
        if (refusal !== undefined) return Response.json({ message: 'не принято' }, { status: refusal })
        return Response.json({ published: answers })
      }
      if (call === 'present') return Response.json({ isPresent: true })
      if (call === 'positions') return Response.json({ positions: {} })
      return Response.json(call === 'publish' ? { published: body.messages!.map(() => true) } : { ok: true })
    },
  })
  return {
    url: server.url.origin,
    requests,
    state,
    /** Every message that came in a `publish`, as «circles frame». */
    published: (): string[] =>
      requests
        .filter(({ call }) => call === 'publish')
        .flatMap(({ body }) =>
          body.messages.map((message: any) => `${message.to.join()} ${JSON.stringify(message.frame)}`),
        ),
    stop: () => server.stop(true),
  }
}
