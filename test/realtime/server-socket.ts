import { until } from '../jobs/until.ts'

/* A tab without the SDK: the JSON protocol of Centrifugo on a bare web socket. */

export interface Heard {
  /** «user:my-app.17» without the area of the portal: «user/17». */
  circle: string
  frame: { t: string; d?: unknown; n?: number; i?: string }
}

const circleOf = (channel: string): string => channel.replace(/:my-app\.?/u, '/').replace(/\/$/u, '')

export async function openSocket(url: string, token: string) {
  const socket = new WebSocket(`${url.replace('http', 'ws')}/connection/websocket`)
  const heard: Heard[] = []
  let bytes = 0
  let circles: string[] | undefined
  let failure: { code: number; message: string } | undefined
  let closed: number | undefined
  const answers = new Map<number, Record<string, unknown>>()
  let id = 1

  const send = (command: object): number => {
    id += 1
    socket.send(JSON.stringify({ id, ...command }))
    return id
  }
  socket.addEventListener('open', () => send({ connect: { token } }))
  socket.addEventListener('close', ({ code }) => {
    closed = code
  })
  socket.addEventListener('message', ({ data }) => {
    bytes += Buffer.byteLength(data as string)
    for (const line of (data as string).split('\n')) {
      const message = JSON.parse(line)
      if (message.id !== undefined) answers.set(message.id, message)
      if (message.connect) circles = Object.keys(message.connect.subs ?? {}).map(circleOf)
      else if (message.error && circles === undefined) failure = message.error
      else if (message.push?.pub) heard.push({ circle: circleOf(message.push.channel), frame: message.push.pub.data })
      else if (Object.keys(message).length === 0) socket.send('{}')
    }
  })

  await until('the connection', async () => circles ?? failure ?? closed)
  return {
    /** The circles the pass has joined; `undefined`: it was refused. */
    circles: circles?.toSorted(),
    failure,
    heard,
    traffic: () => bytes,
    closed: () => until('the closing', async () => closed),
    hears: (topic: string, circle?: string) =>
      until(`${topic} in ${circle ?? 'any circle'}`, async () =>
        heard.find((each) => each.frame.t === topic && (circle === undefined || each.circle === circle)),
      ),
    async join(channel: string, pass: string): Promise<void> {
      const asked = send({ subscribe: { channel, token: pass } })
      const { error } = await until(
        'the subscription',
        async () => answers.get(asked) as { error?: unknown } | undefined,
      )
      if (error) throw new Error(JSON.stringify(error))
    },
    close: () => socket.close(),
  }
}
