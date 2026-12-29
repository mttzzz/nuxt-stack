# The gate and Centrifugo

For whoever runs them. What a portal does with them is in [realtime.md](realtime.md), what a caller or a client without the package does in
[realtime-bare.md](realtime-bare.md).

```
browser ──wss──> the portal's own host, /connection/* ──> Centrifugo ×2 ── Valkey (history, pub/sub)
portal's server ──key of the portal──> gate ×2 ──the only API key──> Centrifugo
```

One Centrifugo serves all portals, and its API key opens everything, so portals do not have it. The gate, a plain Bun program
(`src/realtime/gate/main.ts`), has a key for every portal. It puts each channel and each person into the area of the portal whose key came with the call, and
writes into another portal only by a pair from its settings. A tab gets a pass signed by the gate; without one it can neither join, nor publish, nor read a history.

## Images

```dockerfile
# The gate: one file, nothing is installed.
FROM oven/bun:1.5.0-alpine AS build
ADD https://github.com/mttzzz/nuxt-stack.git#vX.Y.Z /stack
RUN bun build /stack/src/realtime/gate/main.ts --target=bun --outfile=/gate.js

FROM oven/bun:1.5.0-alpine
COPY --from=build /gate.js /gate.js
USER 1000:1000
EXPOSE 3000
CMD ["bun", "/gate.js"]
```

```dockerfile
# Centrifugo of the version the package's tests run on (`CENTRIFUGO_VERSION` in `kit.ts`), with the package's settings.
FROM centrifugo/centrifugo:v6.10.6
COPY centrifugo.json /centrifugo/config.json
```

`centrifugo.json` is `@mttzzz/nuxt-stack/realtime/gate/centrifugo.json`: no addresses, origins or secrets, those come as variables.

## Pods

|              | Gate                                      | Centrifugo                                        |
| ------------ | ----------------------------------------- | ------------------------------------------------- |
| Replicas     | 2                                         | 2, each able to hold everybody                    |
| Memory       | 128 MiB                                   | 512 MiB with `GOMEMLIMIT=400MiB`                  |
| Ports        | 3000                                      | 8000 outside, 9000 inside (API, health, metrics)  |
| Probes       | `/health/live`, `/health/ready`           | `/health` on 9000; `startupProbe` of 70 s or more |
| Grace period | 15 s                                      | 30 s                                              |
| Hardening    | read-only root, non-root, no capabilities |                                                   |

- `/health/ready` of the gate turns true after the first good answer of Centrifugo (address, key and Valkey are right) and does not turn false when Centrifugo fails
  later. After SIGTERM it is false at once; the gate answers for 3 s more and finishes the calls under way.
- A node of Centrifugo waits for Valkey up to a minute at the start.
- **The gate and Centrifugo go out before the portals** that need something new from them: `/v1` only grows, and a tab takes 20 s of silence for a dead
  connection, so a Centrifugo without the `ping_interval` of `centrifugo.json` has every idle tab connect anew at every ping. That interval stays under 20 s for
  the tabs, and so under the 30 s after which Chrome stops an extension's service worker that no frame has reached
  ([realtime-bare.md](realtime-bare.md#a-browser-extension)).
- A rollout of Centrifugo sends half of all sockets back, twice in a row: not with every tag of the package.

## What a portal needs from the cluster

- Its ingress leads `/connection/` of its host to port 8000 of Centrifugo, WebSocket included, and nothing else there. The transports are
  `/connection/websocket`, `/connection/http_stream`, `/connection/sse`, with `/connection/emulation` for the last two.
- Its origin stands in `CENTRIFUGO_CLIENT_ALLOWED_ORIGINS`.
- A key of its own: `GATE_KEY_<PORTAL>` in the gate (the hash), `REALTIME_GATE_KEY` in the portal (the key), and `REALTIME_GATE_URL` with the address of the gate
  inside the cluster. The pod of the portal's migrator gets the last two as well: without them `realtimeSchema` stops the rollout.

```sh
KEY=$(openssl rand -hex 32)
printf %s "$KEY" | sha256sum   # the hash for GATE_KEY_<PORTAL>
```

## Variables of the gate

| Variable                | Needed       | Meaning                                                                                                                                                                                                                                        |
| ----------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GATE_KEY_<PORTAL>`     | one at least | SHA-256 of the portal's key, 64 hex digits; `GATE_KEY_MY_APP` is the portal `my-app`. Without any the gate does not start: at the first launch the hash of the first portal goes in before its rollout. Two, with a comma, while it is changed |
| `GATE_PAIRS`            | no           | `from>to`, with spaces or commas: `from` may publish to the circles of `to`                                                                                                                                                                    |
| `GATE_CENTRIFUGO_URL`   | yes          | the internal port with both nodes behind it: `http://centrifugo:9000`                                                                                                                                                                          |
| `GATE_CENTRIFUGO_KEY`   | yes          | the same as `CENTRIFUGO_HTTP_API_KEY`, 32 characters or more                                                                                                                                                                                   |
| `GATE_CENTRIFUGO_NODES` | no           | how many nodes there are, 2 when not given. While fewer answer, `present` refuses instead of saying that nobody is here                                                                                                                        |
| `GATE_LIMITS`           | no           | limits of a portal other than the common ones: `my-app:rate=2000 my-app:kept=20` (units a second, MiB; 40 MiB at most)                                                                                                                         |
| `GATE_STREAMS`          | no           | portals that [stream answers of a model](#streams), and MiB of Valkey for their histories: `my-app:16`. The others are refused; a former version of the gate passes the variable over                                                          |
| `GATE_TOKEN_SECRET`     | yes          | the same as `CENTRIFUGO_CLIENT_TOKEN_HMAC_SECRET_KEY`, 32 characters or more                                                                                                                                                                   |
| `PORT`                  | no           | 3000                                                                                                                                                                                                                                           |

A mistake in any of them stops the start and names the variable.

## Variables of Centrifugo, beside `centrifugo.json`

| Variable                                                           | Meaning                                     |
| ------------------------------------------------------------------ | ------------------------------------------- |
| `CENTRIFUGO_HTTP_API_KEY`                                          | the API key, known to the gate alone        |
| `CENTRIFUGO_CLIENT_TOKEN_HMAC_SECRET_KEY`                          | the secret of the passes                    |
| `CENTRIFUGO_CLIENT_TOKEN_HMAC_PREVIOUS_SECRET_KEY`                 | the former secret while it is changed       |
| `CENTRIFUGO_CLIENT_ALLOWED_ORIGINS`                                | origins of the portals, with spaces         |
| `CENTRIFUGO_ENGINE_REDIS_ADDRESS`                                  | `redis://host:6379/0`, without a password   |
| `CENTRIFUGO_ENGINE_REDIS_USER`, `CENTRIFUGO_ENGINE_REDIS_PASSWORD` | the user of Valkey and its password         |
| `CENTRIFUGO_ENGINE_REDIS_PREFIX`                                   | `realtime` when not given                   |
| `CENTRIFUGO_CLIENT_CONNECTION_LIMIT`                               | connections of a node, 5,000 when not given |
| `GOMEMLIMIT`                                                       | 80 % of the memory limit                    |

**Changing a portal's key:** a second hash in `GATE_KEY_…`, and only when no gate pod of the former release is left (a leaving one refuses the
new key) the new key in the portal, then the first hash away. **Changing the secret of the passes:** the new
one in Centrifugo with the former as the previous one, then the new one in the gate, and an hour later (the longest pass) the former away.

## Valkey

**Run it with `stream-node-max-bytes 1024`.** The first message of a circle takes about 1.5 KB then; without the setting it takes three times as much and the gate,
which counts for the smaller, would let in too much. Each gate keeps count of what its publications of the last 5 minutes take and answers 429 above 10 MiB for a
portal or 40 MiB for all, so 128 MiB of `maxmemory` is enough for two gates. A portal's 10 MiB is about 6,000 different circles in five minutes.

## Streams

`stream/<name>` carries the answer of a model, frame by frame ([the portal's side](realtime.md#the-answer-of-a-model-streams)). Its settings in `centrifugo.json`: 500 frames for 10 minutes, the numbers of a
stream for an hour, `recovery_max_publication_limit` 500 (one for the whole server; above it a tab gets nothing of the history at all) and `queue_max_size` 4 MiB.

- **To turn it on:** first Centrifugo with the new `centrifugo.json` (a restart, everybody's connections), then the gate, then `GATE_STREAMS` and the portal. A gate that does not know streams
  answers 422 to a frame, one that has not given them, or whose Centrifugo has the former settings, 403: the portal hears `off`.
- `POST /v1/publish` with `{"messages":[{"to":["stream/7"],"frame":{"t":"frame","d":{…}},"seq":12}],"patience":850}`: one stream a message and nothing else in the call. `seq` grows with every
  frame: one that comes after a greater one is not written, `false`; said again, it is answered with its own position; with another `key` than the first it is another frame, `false`. A `key` alone keeps a frame from being written twice for five minutes. `patience`:
  after so many ms the gate gives up. Of several frames of one stream those after one that was not written are `false`. `POST /v1/itemToken` takes `stream/7` as its `circle`.
- **The histories have a share apart** from those of the marks, per gate, and it is counted by what is written: some 0.36 MiB for 500 frames of 0.7 KB. A frame is never refused for it.
  When the share is full, the stream that has been silent longest gives its history up, and a stream of over 1 MiB its own (`realtime_gate_given_up_total`): tabs that listen notice
  nothing, one that comes back from a break reads the snapshot of its portal.

  | Answers at once, 500 frames each | Valkey                                                                       |
  | -------------------------------- | ---------------------------------------------------------------------------- |
  | 1                                | 0.35 MiB                                                                     |
  | 20                               | 7 MiB                                                                        |
  | 100                              | 36 MiB; with `my-app:16` those silent longest have none, and 16 MiB are kept |

  An answer that is over keeps its history for ten minutes more: 16 MiB are some forty of these within ten minutes.

- **Without `seq`** each frame has a key in Valkey, 200 bytes for 5 minutes, and keys cannot be given up. When they fill half of the share the frames without a number get 429.
- **A name leaves 240 bytes in Valkey for an hour**, its history given up or not. When a quarter of the share is names, new ones get 429, some 17,000 an hour with 16 MiB; the streams that are there go on.
- **`maxmemory` of Valkey:** 128 MiB hold two gates with 40 MiB of marks and 16 of streams each. More for streams costs twice as much here.
- Their rate is apart too: 2,000 units a second (twice the portal's `rate`), a frame is one, and one more for each 4 KB and each 10 listeners. That is some 180 answers at once, per gate.
- Beside 1,000 frames a second a mark of another portal is heard in 1.4 ms at the median, as without them, and in 56 ms instead of 10 at the 99th; beside 100 a second in 13. The gate took a quarter of a core.
- **What the queue may cost.** A tab gets its history in one message, and one slower than its messages is thrown out when 4 MiB wait for it. With the usual 1 MiB it was thrown
  out again at each return. So **a hundred tabs that slow at one moment, each with 4 MiB, are 400 MiB, all a node has**; at the usual 0.35 MiB of an answer it takes over a thousand. Measured: 200 tabs
  behind lines of 100 KB/s that ask for 1.5 MB each in one moment: the process grew to 205 MiB (the rest lies in the sockets, which count for the pod), all had it in 16 s.

## Limits

- Bodies of over 16 KB under way at one moment: 6 MiB of a portal, 12 of all, above it 429. A frame waits in the memory of the gate while Centrifugo is waited for: without the
  bound 150 frames of 250 KB at once, with answers after 1.5 s, killed a pod of 128 MiB; with it 400 at once from two portals take 100.
- 100 messages and 1,000 circles in a call, 4 KB a message, 1 MB a body, 200 circles in a pass: 413.
- Calls of a portal, per gate process: 1,000 units a second, five times as many at once. A publication costs one for each circle and one for every 10 connections that
  hear it. Passes, positions and presence have a bucket of their own, so a loop that publishes leaves people their passes. Above it 429 with `retry-after`.
- **What goes to `all` always gets through**, unless the portal is in a loop of just that: a call whose messages all go to `all` has a bucket of its own and is not
  refused for the memory. It stands for whatever was refused.
- Of the memory a call to more than 50 circles may take 80 %, so that a bulk leaves room for small changes. A portal of 2,000 people has room for a bulk to each of
  them every 40 seconds, per gate; beyond that everybody is told. More: `GATE_LIMITS=my-app:kept=20`.
- A call repeated with its `key` within a minute costs a tenth of the units and no memory.
- `item/<kind>/*` in `to` is every record of the kind that somebody has open, for a mark without `d`. The gate asks Centrifugo who has; when it cannot know,
  or there are over 1,000, the message goes to `all`.
- **Time.** An answer of Centrifugo is waited for up to 2 s; after 0.4 s of silence a second attempt goes beside the first. The portal waits for the gate 2.5 s.
  Longer is a loss, repeated with the same `key`.
- A publication with a `key` is written once in five minutes, however often it is repeated; without one it may come twice when a node dies.
- History: `all`, `user`, `session`, `group` keep 100 messages for 5 minutes, `item` none, `stream` 500 for 10. A person has 20 connections on a node, a node 5,000.

## Metrics, `/metrics`

The gate shows its own numbers and those the portals and their tabs hand over: [realtime-metrics.md](realtime-metrics.md), with the dashboard and the alerts.

## Tests and `nuxt dev`

```ts
// test/realtime-kit.ts
import { startRealtime } from '@mttzzz/nuxt-stack/realtime/gate/kit'

/** The real Centrifugo and gate on free ports. With `redis` two nodes behind one address, without it one node that keeps all in its memory. */
export async function withRealtime(work: (gate: string, url: string, key: string) => Promise<void>): Promise<void> {
  const key = crypto.randomUUID()
  const kit = await startRealtime({ portals: { 'my-app': key }, redis: 'redis://127.0.0.1:6379' })
  try {
    await work(kit.gate, kit.url, key)
  } finally {
    await kit.stop()
  }
}
```

All portals of the kit have streams, `streams: { 'my-app': 16 }` names them. `kit.nodes[0].kill()` and `.start()` take a node away and bring it back, `kit.gateProcess` is the gate. The program is fetched from its release once, checked by
sha256, into `~/.cache/nuxt-stack`; linux x64 only.

In `nuxt dev` there is no gate. To have one, start it beside the dev server of a portal:

```ts
// scripts/realtime-dev.ts
import { startRealtime } from '@mttzzz/nuxt-stack/realtime/gate/kit'

const key = crypto.randomUUID()
const kit = await startRealtime({ portals: { 'my-app': key } })
const dev = Bun.spawn(['bun', 'run', 'dev'], {
  env: { ...process.env, REALTIME_GATE_URL: kit.gate, REALTIME_GATE_KEY: key, NUXT_PUBLIC_REALTIME_URL: kit.url },
  stdio: ['inherit', 'inherit', 'inherit'],
})
await dev.exited
await kit.stop()
```

The dev server has no `/connection/*`, so the tab goes to the kit itself: add `runtimeConfig: { public: { realtimeUrl: '' } }` to the config and give `provideRealtime` the second argument
`{ url: useRuntimeConfig().public.realtimeUrl || undefined }`. `kit.url` listens on `127.0.0.1`. The dev database needs the migrator step.

## Without the package

A backend in another language, a widget on somebody else's page, a browser extension, a desktop program: [realtime-bare.md](realtime-bare.md), every call of
`/v1` with its answers, the client and what the cluster gives them.
