# The gate and Centrifugo

For whoever runs them. What a portal does with them is in [realtime.md](realtime.md).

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
  connection, so a Centrifugo without the `ping_interval` of `centrifugo.json` has every idle tab connect anew at every ping.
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

## Limits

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
- History: `all`, `user`, `session`, `group` keep 100 messages for 5 minutes, `item` none. A person has 20 connections on a node, a node 5,000.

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

`kit.nodes[0].kill()` and `.start()` take a node away and bring it back, `kit.gateProcess` is the gate. The program is fetched from its release once, checked by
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

A caller in another language needs its key and `POST <gate>/v1/<call>`. The circles are those of [realtime.md](realtime.md#tables-and-circles-who-hears-what); the gate puts them into the area of the portal whose key
came. An id is a string. `Content-Type` is not looked at.

```sh
# A message to circles: `t` the topic, `d` its data, up to 4 KB together. A repeat with the same `key` within five minutes is written once.
curl "$GATE/v1/publish" -H "Authorization: Bearer $KEY" -d '{"messages":[{"to":["user/17","group/moscow"],"frame":{"t":"orders","d":{"ids":["42"]}},"key":"order-42-paid"}]}'
# {"published":[{"offset":1,"epoch":"TYpw"}]}   for each message; false: not written, say it again with the same key
# A pass for a tab or a socket of your own: it hears these circles. `seconds`: up to 3600.
curl "$GATE/v1/token" -H "Authorization: Bearer $KEY" -d '{"user":"17","circles":["all","user/17","group/moscow"],"seconds":600}'
# {"token":"eyJ…"}
# Has the person a connection open?
curl "$GATE/v1/present" -H "Authorization: Bearer $KEY" -d '{"user":"17"}'
# {"isPresent":false}
# The session has ended or the rights have changed: every connection of the person is closed with the code 3014 and comes back for a new pass.
curl "$GATE/v1/disconnect" -H "Authorization: Bearer $KEY" -d '{"user":"17"}'
# {"ok":true}
```

`token` takes `readMs` too, how many ms ago the reading of the person's rights was begun, and then answers with `at`, where the circle `user/<id>` stands, and with
`isStale: true` when the rights may have changed since: read them again and ask once more with `since`, the `at` of the former answer. A socket that joins `user/<id>` elsewhere
than at `at` has missed a message, perhaps that one: take a new pass.

Also `itemToken` (`{ user, circle: "item/claims/17", seconds }` → `{ token, channel }`, a pass to join one record), `positions` (`{ circles }` → where each
stands) and `move` (`{ user, join, leave }` → `{ ok: true }`). `publish` takes `item/claims/*` too, every record of the kind that somebody has open, for a mark
without `d`.

A refusal is a status with `{ message }`. 401, 403, 404, 413, 422: the call is wrong, do not repeat it. 429: over the limits, nothing written, wait as
`retry-after` says. 5xx or silence: repeat with the same `key`; for `present` it is «not known», not «no».

The connection: any SDK of Centrifugo to `wss://<portal>/connection/websocket` with the pass. Messages are publications of the channels `all:<portal>` and
`<kind>:<portal>.<name>` with the frame `{ "t", "d", "n" }`, `n` being how many hear it; `t` of `@resync` means: read everything again.
