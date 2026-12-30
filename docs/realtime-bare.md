# Live messages without the package

For whoever has nothing of ours installed: a backend in PHP (or anything), a widget inside somebody else's site, a browser extension, a desktop program.
A portal uses [`/realtime`](realtime.md); whoever runs the gate reads [realtime-gate.md](realtime-gate.md).

```
your backend ──your key──> gate, /v1/*
client <──pass── your backend
client ──wss──> live.example.com/connection/* ──> Centrifugo
```

## Circles, `user`, key

| Circle             | Who hears                              | Who joins  |
| ------------------ | -------------------------------------- | ---------- |
| `all`              | every connection of your key           | the pass   |
| `user/<id>`        | every connection of this `user`        | the pass   |
| `session/<id>`     | one sign-in                            | the pass   |
| `group/<name>`     | whoever has it in the pass             | the pass   |
| `item/<kind>/<id>` | whoever has joined it with `itemToken` | the client |

- `user` and the names are words of yours: an account, an employee of an account, a device. The gate never asks what one is. An id is a string.
- **A pass hears what it names, nothing is added.** Put `all` and `user/<user>` into every one: `all` is where the gate says `@resync` after its engine was away,
  `user/<user>` is where it says `@pass` and what `present` counts.
- **`all` is everybody of the key,** every account of yours: what belongs to one account goes to a circle of its own, `group/account-7`.
- A `user` and the part of a circle after its kind: latin letters, digits and `_ . / ~ -`, 1 to 128. Anything else is 422, `@`, `:`, `%` and a space included: write
  such a byte as `~` and two hex digits (`LiveGate::name` below), `anna@example.com` is `anna~40example.com`. Longer than 128: a hash.
- **A key is an area of its own,** named by its variable in the gate: `GATE_KEY_MY_APP` is `my-app`, and its channels are `all:my-app`, `user:my-app.17`. The name
  is chosen for good: under another one every client is somewhere else. The two keys of a change are one area.

## The calls

`POST <gate>/v1/<call>` with `Authorization: Bearer <key>` and a JSON body; `Content-Type` is not looked at. The key is for your servers, never for a client.
Below every call stands its answer, `…` is a value that differs each time.

### `publish`

```sh
curl "$GATE/v1/publish" -H "Authorization: Bearer $KEY" \
  -d '{"messages":[{"to":["user/17","group/account-7"],"frame":{"t":"orders","d":{"ids":["42"]}},"key":"order-42-paid"}]}'
# → 200 {"published":[{"offset":1,"epoch":"…"}]}
```

- Up to 100 messages and 1,000 circles in a call.
- `frame`: `t`, the topic, up to 100 characters and not beginning with `@`; `d`, any JSON. Both together up to 4,096 bytes.
- `key`, up to 200 characters: said again within five minutes it is written once.
- For each message, where it now stands in its first circle, or `false`: not written, say it again with the same `key`.
- Rarely: `age`, the milliseconds since it happened; `frame.i`, up to 64 characters, handed on as it is; `portal`, another area, with a pair in `GATE_PAIRS`;
  `item/<kind>/*` in `to`, every record of the kind that somebody has open, for a frame without `d`.
- `{"t":"@resync"}` ("read again") is yours to say too.

### `token`

A pass for one connection, for a client of yours whom you have recognised.

```sh
curl "$GATE/v1/token" -H "Authorization: Bearer $KEY" \
  -d '{"user":"17","circles":["all","user/17","group/account-7"],"seconds":600}'
# → 200 {"token":"eyJ…"}
```

Up to 200 circles, none of `item/`. `seconds`: 1 to 3600; the SDK renews without any jitter, so give a random number from 540 to 600. `"isVisit": true`, an "enter
as" visit, is not counted by `present`.

With `readMs`, how many ms ago the reading of the person's rights was begun, the answer has `at` too, where the circle `user/<id>` stands, and `"isStale": true` when the
rights may have changed since: read them again and ask once more with `since`, the `at` of the former answer. A client that joins `user/<id>` elsewhere than at
`at` has missed a message, perhaps that very one: it takes a new pass.

### `itemToken`

A pass to join one record, by the client itself.

```sh
curl "$GATE/v1/itemToken" -H "Authorization: Bearer $KEY" -d '{"user":"17","circle":"item/orders/42","seconds":600}'
# → 200 {"token":"eyJ…","channel":"item:my-app.orders/42"}
```

With `"joinSeconds"` (up to 5) the pass is good for joining that long, and `seconds` is how long the client stays without a new one.

### `listeners`, `positions`, `present`

```sh
# Connections in each circle, not older than a second.
curl "$GATE/v1/listeners" -H "Authorization: Bearer $KEY" -d '{"circles":["all","user/17"]}'
# → 200 {"counts":[0,0]}
# Where each circle stands. Ask before you read your data and hand both to the client: see `positions` of `live.ts`.
curl "$GATE/v1/positions" -H "Authorization: Bearer $KEY" -d '{"circles":["user/17","group/quiet"]}'
# → 200 {"positions":{"user/17":{"offset":1,"epoch":"…"},"group/quiet":{"offset":0,"epoch":"…"}}}
# Has the person a connection in `user/<user>`? A silent one is closed within half a minute.
curl "$GATE/v1/present" -H "Authorization: Bearer $KEY" -d '{"user":"17"}'
# → 200 {"isPresent":false}
```

A circle that did not answer in time is absent from `positions`. `present` answers 503 when it cannot know: that is not "no".

### `disconnect`, `move`

```sh
# The session has ended or the rights have changed: every connection of the person is closed and asks your backend for a new pass.
curl "$GATE/v1/disconnect" -H "Authorization: Bearer $KEY" -d '{"user":"17"}'
# → 200 {"ok":true}
# The live connections change circles without a break. Change your own data first: the client comes for a new pass at once.
curl "$GATE/v1/move" -H "Authorization: Bearer $KEY" -d '{"user":"17","join":["group/account-8"],"leave":["group/account-7"]}'
# → 200 {"ok":true}
```

### `stats`

What the package counts in its pods and tabs. A caller without it has nothing to send.

```sh
curl "$GATE/v1/stats" -H "Authorization: Bearer $KEY" -d '{"sums":[]}'
# → 200 {"ok":true}
```

## From TypeScript

A server that has the package but speaks for people who are not its own (a widget on somebody else's site) calls the gate by the same function as
`defineRealtime`, deadline and second attempt included:

```ts
// pass.ts
import { callGate, gateFromEnv } from '@mttzzz/nuxt-stack/realtime/gate/caller'

/** `undefined`: the live messages are away for now, the page works without them. */
export async function passFor(user: string): Promise<string | undefined> {
  const gate = gateFromEnv() // REALTIME_GATE_URL and REALTIME_GATE_KEY; `undefined` without an address
  if (!gate) return undefined
  const pass = await callGate(gate, 'token', { user, circles: ['all', `user/${user}`], seconds: 600 })
  if (pass.is === 'refused') throw new Error(`a defect of the call: ${pass.why}`)
  return pass.is === 'done' ? pass.answer.token : undefined // else `lost`: worth another try
}
```

It never throws for a gate that is down.

## Refusals

A refusal is a status with `{"message": "…"}`: why, in Russian, without your values.

| Status | What                                                  | Then                                             |
| ------ | ----------------------------------------------------- | ------------------------------------------------ |
| 401    | no such key                                           | keep the message: a key being changed, or wrong  |
| 403    | `portal` without a pair                               | the same                                         |
| 404    | no such call, or not a `POST`                         | the same: the gate may be older than your caller |
| 413    | over a limit of size                                  | a defect of yours, never repeat                  |
| 422    | the body is not what the call takes                   | a defect of yours, never repeat                  |
| 429    | over the rate or the memory of the key, `retry-after` | nothing was written: wait that long              |
| 503    | the message service is silent                         | repeat                                           |

```sh
curl "$GATE/v1/token" -H "Authorization: Bearer not-a-key" -d '{}'
# → 401 {"message":"…"}
curl "$GATE/v1/token" -H "Authorization: Bearer $KEY" -d '{"user":17,"circles":[],"seconds":600}'
# → 422 {"message":"…"}
curl "$GATE/v1/nothing" -H "Authorization: Bearer $KEY" -d '{}'
# → 404 {"message":"…"}
```

## Time, and what to repeat

- The gate works up to 2 s on a call: wait **2.5 s**, and **1 s** for what somebody stands waiting for (`token`, `positions`, `present`). A caller that gives up
  before the gate asks again for work that is still being done.
- Repeat after silence, a 5xx and `false`: `publish` with the same `key` (without one it may come twice), `disconnect` and `move` as they are.
- What you could not say at all, owe: when the gate answers again publish `{"t":"@resync"}` to those circles, and everybody there reads again.

## More than 4 KB

Send a mark, `{"t":"orders","d":{"ids":["42"]}}`, and let the client read what it names through your own API, where your rights are checked.

## PHP

No dependencies but the curl extension.

```php
<?php

declare(strict_types=1);

// Not sent, or not known to be: say it again later, a publication with the same key.
final class LiveLost extends RuntimeException
{
    public function __construct(string $why, public readonly int $retryAfter = 0)
    {
        parent::__construct($why);
    }
}

// A defect of the call: the same again tomorrow is refused too.
final class LiveRefused extends RuntimeException
{
}

final class LiveGate
{
    public function __construct(private readonly string $url, private readonly string $key)
    {
    }

    // A word of yours as a `user` or a name of a circle: every byte that is not allowed becomes `~` and two hex digits.
    public static function name(string $word): string
    {
        return preg_replace_callback('#[^A-Za-z0-9_./-]#', static fn (array $byte): string => '~' . bin2hex($byte[0]), $word);
    }

    // The same `$key` within five minutes is written once: give the id of what has happened, and your queue may repeat freely.
    public function publish(array $to, string $topic, mixed $data = null, ?string $key = null): void
    {
        $frame = $data === null ? ['t' => $topic] : ['t' => $topic, 'd' => $data];
        $message = ['to' => array_values($to), 'frame' => $frame, 'key' => $key ?? bin2hex(random_bytes(16))];
        $this->call('publish', ['messages' => [$message]], 2500, static fn (array $answer): bool => $answer['published'][0] !== false);
    }

    public function token(string $user, array $circles): string
    {
        $body = ['user' => $user, 'circles' => array_values($circles), 'seconds' => random_int(540, 600)];

        return $this->call('token', $body, 1000)['token'];
    }

    public function positions(array $circles): array
    {
        return $this->call('positions', ['circles' => array_values($circles)], 1000)['positions'];
    }

    // `null`: it cannot be known now.
    public function present(string $user): ?bool
    {
        try {
            return $this->call('present', ['user' => $user], 1000)['isPresent'];
        } catch (LiveLost) {
            return null;
        }
    }

    public function disconnect(string $user): void
    {
        $this->call('disconnect', ['user' => $user], 2500);
    }

    public function move(string $user, array $join = [], array $leave = []): void
    {
        $this->call('move', ['user' => $user, 'join' => array_values($join), 'leave' => array_values($leave)], 2500);
    }

    private function call(string $name, array $body, int $ms, ?Closure $isDone = null): array
    {
        $sent = json_encode($body, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        // Twice: a pod of the gate may have just gone. Every call is safe to repeat, a publication by its key.
        for ($attempt = 1; ; $attempt++) {
            $wait = 0;
            $curl = curl_init("{$this->url}/v1/{$name}");
            curl_setopt_array($curl, [
                CURLOPT_POSTFIELDS => $sent,
                CURLOPT_HTTPHEADER => ["Authorization: Bearer {$this->key}", 'Content-Type: application/json', 'Expect:'],
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_TIMEOUT_MS => $ms,
                CURLOPT_NOSIGNAL => true,
                CURLOPT_HEADERFUNCTION => static function ($curl, string $line) use (&$wait): int {
                    if (stripos($line, 'retry-after:') === 0) {
                        $wait = (int) substr($line, 12);
                    }

                    return strlen($line);
                },
            ]);
            $text = curl_exec($curl);
            $status = curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
            $answer = is_string($text) ? json_decode($text, true) : null;
            if ($status === 200 && is_array($answer) && ($isDone === null || $isDone($answer))) {
                return $answer;
            }
            $why = "{$name}: " . ($status ?: curl_error($curl)) . ' ' . ($answer['message'] ?? '');
            if ($status === 413 || $status === 422) {
                throw new LiveRefused($why);
            }
            // 429: nothing was written, and nothing will be before `retry-after`. 401, 403, 404: asking at once changes nothing.
            if ($attempt === 2 || ($status >= 400 && $status < 500)) {
                throw new LiveLost($why, $wait);
            }
        }
    }
}
```

## The client

The SDK `centrifuge` `^5.9` and this file, imported when the first screen is drawn: a chunk of its own, 25 KB gzip (105 KB minified).

```ts
// live.ts
import { Centrifuge, UnauthorizedError } from 'centrifuge'

export interface Frame {
  t: string
  d?: unknown
  /** How many connections hear it. */
  n?: number
}

export interface LiveOptions {
  /** The host of the message service, `https://live.example.com`. */
  host: string
  /** A new pass from your backend; `undefined`: nobody is signed in. It throws when the backend cannot be asked: it is asked again. */
  pass: () => Promise<string | undefined>
  /** Reads again what is on the screen. A failure is its own to handle. */
  read: () => void
  message: (frame: Frame, circle: string) => void
  /** What your backend had of `positions` before your first read: with them the first connection reads nothing twice. */
  positions?: Readonly<Record<string, { offset: number; epoch: string }>>
}

/** `all:my-app` is `all`, `group:my-app.account-7` is `group/account-7`. */
const circleOf = (channel: string): string => channel.replace(/:[^.]*\.?/, (area) => (area.endsWith('.') ? '/' : ''))

/** Connects and stays connected until `close`. */
export function connectLive({ host, pass, read, message, positions = {} }: LiveOptions) {
  let back: ReturnType<typeof setTimeout> | undefined
  let reading: ReturnType<typeof setTimeout> | undefined
  let lostAt = 0
  const readIn = (ms: number): void => {
    reading ??= setTimeout(() => {
      reading = undefined
      read()
    }, ms)
  }
  // Everybody finds a loss at the same moment: each reads at a random time, and once in 30 s at most.
  const lost = (): void => {
    if (reading !== undefined) return
    const wait = Math.max(lostAt + 30_000 - Date.now(), 1000 + Math.random() * 4000)
    lostAt = Date.now() + wait
    readIn(wait)
  }

  const socket = host.replace(/^http/, 'ws')
  const client = new Centrifuge(
    [
      { transport: 'websocket', endpoint: `${socket}/connection/websocket` },
      // For a network that lets no socket through.
      { transport: 'http_stream', endpoint: `${host}/connection/http_stream` },
    ],
    {
      emulationEndpoint: `${host}/connection/emulation`,
      async getToken() {
        const token = await pass()
        // No session: the SDK stops asking.
        if (token === undefined) throw new UnauthorizedError('')
        return token
      },
      minReconnectDelay: 1000,
      maxReconnectDelay: 30_000,
      timeout: 20_000,
    },
  )

  client.on('subscribed', ({ channel, wasRecovering, recovered, streamPosition }) => {
    if (wasRecovering) {
      if (!recovered) lost()
      return
    }
    // A circle joined: what was published since your read has not come.
    const seen = positions[circleOf(channel)]
    if (!seen || seen.epoch !== streamPosition?.epoch || seen.offset < streamPosition.offset) readIn(0)
  })
  // The server has taken a circle away: what it showed is not the person's any more.
  client.on('unsubscribed', () => readIn(0))
  client.on('publication', ({ channel, data }) => {
    const frame = data as Frame
    if (frame.t === '@resync') lost()
    else if (frame.t === '@pass') {
      // The circles have changed. What is on the screen may not be the person's any more, and the pass in hand names the former circles.
      readIn(0)
      queueMicrotask(() => {
        client.disconnect()
        client.setToken('')
        client.connect()
      })
    } else message(frame, circleOf(channel))
  })
  // From 3500 on the SDK gives up for good: back later, with a new pass.
  client.on('disconnected', ({ code }) => {
    if (code < 3500) return // 0: by `close`; 1: nobody is signed in
    back = setTimeout(
      () => {
        client.setToken('')
        client.connect()
      },
      code === 3502 ? 0 : 300_000 * (1 + Math.random()),
    )
  })
  client.connect()

  return {
    client,
    close(): void {
      clearTimeout(back)
      client.disconnect()
      clearTimeout(reading)
    },
  }
}
```

**Call it after your first read has succeeded,** not at once: many connections of a page live for seconds, and an open socket is no proof that the page can read.

**The three options.** The SDK's own are 0.1 s, 20 s and 5 s. On a slow phone the name, TLS, the handshake and the first answer with all that was missed take more
than 5 s: it gives up on work the server is doing and comes again at once, and a crowd that returns after a rollout does so together.

**What arrives.** `{ t, d, n }`. Two topics are the gate's and `live.ts` takes them: `@resync`, something was lost on the way, and `@pass`, the circles of the
person have changed (`move`, and `disconnect` just before it closes). When every one of the `n` reads your API after a message, let each wait a random time up to
`n × t / 3`, `t` being what the read costs your server.

**A break.** The SDK comes back by itself and gets what its circles were told meanwhile, up to 5 minutes and 100 messages back: `recovered: true`.
`recovered: false` says that some of it is gone: read again all that the circle's messages keep fresh. Recovery brings old messages too: one that is good for a
moment only (a call to answer) carries its time in `d`, by your server's clock, and the client passes over an old one. (The `s` of a frame is not it: one message
in ten seconds carries it, to measure the way.)

| Code             | What                                      | Then                                                              |
| ---------------- | ----------------------------------------- | ----------------------------------------------------------------- |
| 3001             | a node is leaving                         | the SDK comes back                                                |
| 3005, 3006       | a pass has run out                        | the same, with a new pass                                         |
| 3008, 3010, 3012 | too slow, a gap, no pong                  | the same                                                          |
| 3014             | your `disconnect`                         | asks for a new pass and forgets its positions: `recovered: false` |
| 1                | `pass` said `undefined`                   | closed: connect again after a sign-in                             |
| 3500             | a pass signed by another secret           | closed for good: `live.ts` comes back in 5–10 min                 |
| 3501             | a connection without a pass               | the same                                                          |
| 3502             | nothing said in time: the page was asleep | the same, at once                                                 |
| 3504             | over 20 connections of a `user` on a node | the same, in 5–10 min                                             |

**Closed networks.** A proxy that lets no WebSocket through gets `https://live.example.com/connection/http_stream`, with its commands
posted to `…/connection/emulation`: the list in `live.ts`, tried in that order. The SDK knows `sse` as well: it puts the pass into the address, where the logs of the way keep it, so it is off.

**One record while it is open:** your backend calls `itemToken` and hands on `{ token, channel }`; then
`const record = client.newSubscription(channel, { token, getToken })`, `record.on('publication', …)`, `record.subscribe()`, and on leaving
`record.unsubscribe()` with `client.removeSubscription(record)`. An `item` keeps no history: read the record at every `subscribed`.

### A page: one connection a browser

A tab out of sight lets its connection go after a minute, and of the tabs that are seen one connects for all, by a Web Lock.

```ts
// one.ts
/** `connect` in one tab at a time: a seen one. It is closed by what `connect` has returned. */
export function oneOfTabs(connect: () => () => void): void {
  if (!('locks' in navigator)) {
    connect()
    return
  }
  let wanted: AbortController | undefined
  let rest: ReturnType<typeof setTimeout> | undefined
  const look = (): void => {
    clearTimeout(rest)
    if (document.hidden) {
      rest = setTimeout(() => {
        wanted?.abort()
        wanted = undefined
      }, 60_000)
      return
    }
    if (wanted) return
    const own = (wanted = new AbortController())
    navigator.locks
      .request('live', { signal: own.signal }, () => {
        const close = connect()
        // Held until this tab gives it back or is closed.
        const { promise, resolve } = Promise.withResolvers<void>()
        own.signal.addEventListener('abort', () => {
          close()
          resolve()
        })
        return promise
      })
      .catch(() => {}) // given back while still waiting
  }
  document.addEventListener('visibilitychange', look)
  look()
}
```

```ts
// widget.ts
import { connectLive, type Frame } from './live.ts'
import { oneOfTabs } from './one.ts'

// Yours: a pass from your backend, the read of what the widget shows, a message on the screen.
declare function pass(): Promise<string | undefined>
declare function read(): Promise<void>
declare function show(frame: Frame, circle: string): void

await read()

// The lock and the channel are of one origin: a widget on many sites holds one connection for each of them.
const tabs = new BroadcastChannel('live')
tabs.onmessage = ({ data }) => (data === 'read' ? void read() : show(data.frame, data.circle))

oneOfTabs(
  () =>
    connectLive({
      host: 'https://live.example.com',
      pass,
      read: () => {
        tabs.postMessage('read')
        void read()
      },
      message: (frame, circle) => {
        tabs.postMessage({ frame, circle })
        show(frame, circle)
      },
    }).close,
)
```

### A browser extension

Connect from the service worker: a content script sends the origin of the page it sits in. No offscreen document is needed. Chrome stops a worker after 30 s
without an event, and every frame of the socket is one (Chrome 116+); the server pings every 15 s, so a connected worker stays. An alarm starts a stopped one,
which reads again: what the SDK knew went with it. The manifest needs `"permissions": ["alarms"]`, `"minimum_chrome_version": "120"` (alarms of 30 s) and
`"background": { "service_worker": "worker.js", "type": "module" }`.

```ts
// worker.ts
import { connectLive, type Frame } from './live.ts'

// Or `@types/chrome`.
declare const chrome: {
  alarms: {
    create: (name: string, info: { periodInMinutes: number }) => unknown
    onAlarm: { addListener: (wake: () => void) => void }
  }
  runtime: { onStartup: { addListener: (wake: () => void) => void } }
}
declare function pass(): Promise<string | undefined>
declare function read(): Promise<void>
declare function show(frame: Frame, circle: string): void

let close: (() => void) | undefined
// After a sign-in: `close?.()`, `close = undefined`, `wake()`.
async function wake(): Promise<void> {
  if (close) return
  await read()
  close ??= connectLive({ host: 'https://live.example.com', pass, read: () => void read(), message: show }).close
}
chrome.alarms.onAlarm.addListener(wake)
chrome.runtime.onStartup.addListener(wake)
void chrome.alarms.create('live', { periodInMinutes: 0.5 })
void wake()
```

### A desktop program

`live.ts` as it is, wherever there is a global `WebSocket`. A program sends no `Origin`; a program that shows a webview is a page and sends one of its own.

## What the cluster needs

- **A host** such as `live.example.com`, with TLS: its `/connection/` leads to port 8000 of Centrifugo, WebSocket included, and nothing else there. A backend
  outside the cluster needs a way to the gate as well: `/v1/` alone, not `/metrics`.
- **Origins,** in `CENTRIFUGO_CLIENT_ALLOWED_ORIGINS`, patterns with spaces between, in any case of letters:

| Client                      | Sends                                              | In the list                                                                 |
| --------------------------- | -------------------------------------------------- | --------------------------------------------------------------------------- |
| a widget in somebody's page | the origin of that page                            | `https://*.example.com https://example.com`                                 |
| an extension                | `chrome-extension://<id>`                          | just that; Firefox gives every installation its own id: `moz-extension://*` |
| a program                   | nothing                                            | nothing: it is always let in                                                |
| a webview of a program      | its own: `tauri://localhost`, `file://`, `null`, … | as Centrifugo's log names it                                                |

`*` is any run of signs, dots and colons included: `https://*.example.com` takes a subdomain of any depth, not `https://example.com`, not `http://`, not
`:8443`; `https://*example.com` would take `evilexample.com`. Whoever is refused gets 403, its SDK sees a dead network and goes on trying, and Centrifugo logs
`request Origin is not authorized` with the origin. The list keeps other sites' pages out and is no lock, a program writes what it likes: the pass is the lock.

- **Limits** of a key, in the gate: `GATE_LIMITS=my-app:rate=2000 my-app:kept=20` — units a second (1,000 when not given; five times as many at once) and MiB of
  history (10), for each gate. A publication costs a unit for each circle and one for every 10 connections that hear it; a pass or `present` a tenth.
- **Connections** are limited by Centrifugo, one number for all keys: 20 of a `user` and 5,000 in all on a node
  (`CENTRIFUGO_CLIENT_USER_CONNECTION_LIMIT`, `CENTRIFUGO_CLIENT_CONNECTION_LIMIT`).

## From a server of the Pusher protocol

1. Your publisher writes to both; a failure of the new one does not fail the old.
2. New builds of your clients connect here, old ones stay where they are.
3. The old server goes when nobody is on it. `listeners` of `all` says how many have arrived here.

| There                                 | Here                                                                  |
| ------------------------------------- | --------------------------------------------------------------------- |
| app key and secret, a signed HTTP API | the key of `GATE_KEY_<NAME>`, on the server alone                     |
| an event on up to 100 channels        | a message to up to 1,000 circles                                      |
| event name; data of 10 KB or more     | `t`; `d` up to 4 KB, more is read by the client                       |
| public channels                       | none: every connection needs a pass                                   |
| private channels, an auth endpoint    | circles in a pass from your backend; `itemToken` for one joined later |
| client events (whispers)              | none: the client tells your backend, which publishes                  |
| leaving out the sender (`socket_id`)  | none: put an id of the sender into `d`, and it passes over its own    |
| presence channels, their members      | none: who is where is your backend's to keep; `present`               |
| channel occupancy                     | `listeners`                                                           |
| what was said during a break is lost  | 5 minutes of history, recovered by the SDK                            |
