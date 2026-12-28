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
- **The gate goes out before the portals** that need something new from it: `/v1` only grows.
- A rollout of Centrifugo sends half of all sockets back, twice in a row: not with every tag of the package.

## What a portal needs from the cluster

- Its ingress leads `/connection/` of its host to port 8000 of Centrifugo, WebSocket included, and nothing else there. The transports are
  `/connection/websocket`, `/connection/http_stream`, `/connection/sse`, with `/connection/emulation` for the last two.
- Its origin stands in `CENTRIFUGO_CLIENT_ALLOWED_ORIGINS`.
- A key of its own: `GATE_KEY_<PORTAL>` in the gate (the hash), `REALTIME_GATE_KEY` in the portal (the key), and `REALTIME_GATE_URL` with the address of the gate
  inside the cluster.

```sh
KEY=$(openssl rand -hex 32)
printf %s "$KEY" | sha256sum   # the hash for GATE_KEY_<PORTAL>
```

## Variables of the gate

| Variable                | Needed       | Meaning                                                                                                                      |
| ----------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `GATE_KEY_<PORTAL>`     | one at least | SHA-256 of the portal's key, 64 hex digits; `GATE_KEY_MY_APP` is the portal `my-app`. Two, with a comma, while it is changed |
| `GATE_PAIRS`            | no           | `from>to`, with spaces or commas: `from` may publish to the circles of `to`                                                  |
| `GATE_CENTRIFUGO_URL`   | yes          | the internal port with both nodes behind it: `http://centrifugo:9000`                                                        |
| `GATE_CENTRIFUGO_KEY`   | yes          | the same as `CENTRIFUGO_HTTP_API_KEY`, 32 characters or more                                                                 |
| `GATE_CENTRIFUGO_NODES` | no           | how many nodes there are, 2 when not given. While fewer answer, `present` refuses instead of saying that nobody is here      |
| `GATE_LIMITS`           | no           | limits of a portal other than the common ones: `my-app:rate=2000 my-app:kept=20` (units a second, MiB; 40 MiB at most)       |
| `GATE_TOKEN_SECRET`     | yes          | the same as `CENTRIFUGO_CLIENT_TOKEN_HMAC_SECRET_KEY`, 32 characters or more                                                 |
| `PORT`                  | no           | 3000                                                                                                                         |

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

**Changing a portal's key:** a second hash in `GATE_KEY_…`, then the new key in the portal, then the first hash away. **Changing the secret of the passes:** the new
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
- **Time.** An answer of Centrifugo is waited for up to 2 s; after 0.4 s of silence a second attempt goes beside the first. The portal waits for the gate 2.5 s.
  Longer is a loss, repeated with the same `key`.
- A publication with a `key` is written once in five minutes, however often it is repeated; without one it may come twice when a node dies.
- History: `all`, `user`, `session`, `group` keep 100 messages for 5 minutes, `item` none. A person has 20 connections on a node, a node 5,000.

## Metrics of the gate, `/metrics`

| Metric                                | Labels             | Meaning                                                                                     |
| ------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------- |
| `realtime_gate_published_total`       | `portal`           | publications written, one for each channel                                                  |
| `realtime_gate_lost_total`            | `portal`           | publications that Centrifugo has not confirmed                                              |
| `realtime_gate_refused_total`         | `portal`, `reason` | calls refused: `key` (no portal), `pair`, `shape`, `size`, `rate`, `memory`, `path`         |
| `realtime_gate_call_duration_seconds` | `portal`, `call`   | histogram of the calls whose body was read                                                  |
| `realtime_gate_kept_bytes`            | `portal`           | what the portal's publications of five minutes take in Valkey, by the count of this process |
| `realtime_gate_centrifugo_up`         |                    | the last call or probe was carried out                                                      |

Worth an alert: `centrifugo_up` at 0 for a minute; `lost` growing; `refused` with `rate` or `memory`: a portal in a loop, or one that has outgrown its share.

## The real thing in tests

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
