# Metrics of live data

A portal is scraped by nobody. The gate shows everything at `/metrics`, with a label `portal`:

- what it sees itself: messages, bytes, connections, people, refusals;
- what a pod of a portal hands over every 15 s with a call of its own, `POST /v1/stats`. No request waits for it. What a silent gate has not taken comes with the
  next call; a gate that does not know the call (an older one) is left alone for ten minutes;
- what a tab has counted, in a header of the pass it asks for anyway, once in nine minutes. There is no request for the metrics. A tab that is closed leaves its
  sums in `localStorage` for the next pass of the same browser, for a quarter of an hour.

Nothing has to be switched on. Without `stack.realtime` nothing of it is in a build, and without `REALTIME_GATE_URL` nothing is counted.

**How to add them up.** There are two gates. Counters and histograms: `sum`, whichever gate they came to. `realtime_gate_sockets` and `realtime_gate_people` are read by both
from Centrifugo and are one number twice: `max by (portal)`. Everything handed over is a sum; there is no gauge among it, because each gate would keep an old one.
`rate` over 5 minutes for the pod's numbers, over 20 for those of tabs. What happens rarely (lost, refused, reconnects) by `increase_pure`: such a counter
appears together with its first value, and `rate` and `increase` do not see that one.

**Labels come from code.** A table, a topic, a route as it is declared, a word of a closed list. The gate has the names in a table of its own (`src/realtime/metrics.ts`) and
leaves out what is not there; a route with a number in it is counted as `other`. A portal has 300 lines at most (fewer when there are more than 16 portals), and half of them for tables and routes:
the rest go into `other`, so the totals stay right, and `realtime_gate_folded_total` grows.

## The gate itself

| Metric                                               | Labels          | Meaning                                                                                                                                                |
| ---------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `realtime_gate_sockets`                              |                 | gauge, `max by (portal)`: open connections of tabs                                                                                                     |
| `realtime_gate_people`                               |                 | gauge, `max by (portal)`: people with a connection; "enter as" visits do not count                                                                     |
| `realtime_gate_published_total`                      | `kind`, `topic` | publications written, one for each channel                                                                                                             |
| `realtime_gate_delivered_total`                      | `kind`, `topic` | the same by the connections that hear them, as they were counted up to 5 s before                                                                      |
| `realtime_gate_delivered_bytes_total`                | `kind`, `topic` | bytes of these messages, without TLS and pings                                                                                                         |
| `realtime_gate_delivered_peak`                       |                 | gauge: deliveries of the busiest second of the last minute, by this gate                                                                               |
| `realtime_gate_passes_peak`                          |                 | gauge: the same of passes given: a crowd that comes back                                                                                               |
| `realtime_gate_lost_total`                           |                 | publications that Centrifugo has not confirmed at the first call; those with a key come again, and a repeat is counted neither here nor in `published` |
| `realtime_gate_refused_total`                        | `reason`        | calls refused: `key` (without a portal), `pair`, `streams` (the portal has none), `shape`, `size`, `rate`, `memory`, `path`                            |
| `realtime_gate_call_duration_seconds`                | `call`          | histogram of the calls whose body was accepted for work: `publish` and `other`                                                                         |
| `realtime_gate_kept_bytes`                           |                 | gauge: what the publications of five minutes take in Valkey, by the count of this gate                                                                 |
| `realtime_gate_streams_bytes`                        |                 | gauge: the same of the histories of [streams](realtime-gate.md#streams), for portals that have them                                                    |
| `realtime_gate_given_up_total`                       |                 | histories of streams given up for want of room, or as too long for one message: only a tab that comes back from a break reads a snapshot               |
| `realtime_gate_centrifugo_up`                        | (no `portal`)   | gauge: the last call or probe was carried out                                                                                                          |
| `realtime_gate_series`, `realtime_gate_folded_total` |                 | lines of the portal here; sums that went into `other` or were left out                                                                                 |

## Handed over by pods

| Metric                                                                   | Labels             | Meaning                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------ | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `realtime_fresh_seconds`                                                 | `stage`            | histogram from the commit: `told` by the pod, `heard` by the tab, on the `screen`                                                                                                                                                                                                                |
| `realtime_reads_total`                                                   | `route`, `brought` | reads caused by messages; `brought`: `new`, `same`, or `unknown` when the tab had no answer yet or the endpoint names no state                                                                                                                                                                   |
| `realtime_runs_total`                                                    | `route`            | times the work for them was done: `reads / runs` is how many tabs one run has answered. `sessions`: sessions of many, read together                                                                                                                                                              |
| `realtime_run_seconds_total`, `realtime_run_database_seconds_total`      | `route`            | time of these runs without the wait for a place; of it the statements, the wait for a connection included, those at the same time added up                                                                                                                                                       |
| `realtime_answers_total`                                                 | `how`              | answers to reads of live queries, clicks among them: `same`, `difference`, `whole`, `forgotten` (whole, because the pod did not know the state of the tab), `gone` (the tab had left before its turn)                                                                                            |
| `realtime_answer_length_total`                                           | `part`             | characters of the answers to reads with a state, before compression: `sent` and `spared`                                                                                                                                                                                                         |
| `realtime_line_wait_seconds`                                             | `line`             | histogram: `usual`, `dear`: the wait for a place, with that for the memory of the pod (`caughtUp`); `run`: how long a read waited for the run that answers it                                                                                                                                    |
| `realtime_memory_drops_total`                                            |                    | reads before which a pod dropped the rows it keeps in its memory: in a second it was not proven that they are not old                                                                                                                                                                            |
| `realtime_line_busy_seconds_total` / `realtime_line_place_seconds_total` | `line`             | how full the lines are: three places in a pod, counted as `usual`, of which the `dear` hold one at most                                                                                                                                                                                          |
| `realtime_changes_total`                                                 | `table`            | lines of the log of changes that were told; `realtime_fresh_seconds_count{stage="told"}` is into how many tellings they were merged                                                                                                                                                              |
| `realtime_told_everybody_total`                                          | `table`, `reason`  | a table was told to everybody because it was not known whom it concerns: `any` (`truncate` or a failed trigger), `circles` (`circlesOf` failed), `column` (a trigger of another version), `many` (over the bound), `full` (the gate had no room), `owner` (a row of `watchOf` without its owner) |
| `realtime_log_behind_seconds`                                            |                    | histogram: age of the oldest change not told yet                                                                                                                                                                                                                                                 |
| `realtime_log_bytes`, `realtime_log_age_seconds`                         |                    | `_sum` / `_count`: size of the log with its index, age of its oldest line                                                                                                                                                                                                                        |
| `realtime_log_horizon_seconds`                                           | `holder`           | `_sum` / `_count`: how long the oldest transaction of the database server has been seen open: `own`, `neighbour` (another database), `replica`, `nobody`                                                                                                                                         |
| `realtime_resyncs_total`                                                 | `reason`           | orders to read everything again: `debt` (the gate was away), `late` (nobody read the log for ten minutes), `moved` (another server of the database, after a failover), `foreign` (a copy of the database), `engine` (Valkey was away: said by the gate, 2 s after it is back)                    |
| `realtime_calls_lost_total`                                              | `why`              | calls the gate has not carried out, each repeat by itself: `silent`, `full` (no room now: no loss, everybody is told instead), `barred` (the key or the call is not known to the gate), `refused` (the call is wrong)                                                                            |
| `realtime_passes_total`                                                  | `of`, `result`     | `connection`, `item` or `stream`; `given`, `refused` (no session, no right), `silent` (the gate or the sessions did not answer), `failed`                                                                                                                                                        |
| `realtime_tab_reports_total`                                             | `result`           | reports of tabs: `taken`, `cut` (more than a tab can have lived through, or unknown words), `refused` (more than 60 of a session in ten minutes)                                                                                                                                                 |

## Handed over by tabs

| Metric                           | Labels                | Meaning                                                                                                                                                                                              |
| -------------------------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `realtime_tab_seconds_total`     | `state`               | seconds tabs were open: `visible`, `hidden`, `asleep` (hidden and without a connection, as counted by their neighbours in the browser). `rate` of it is how many are open                            |
| `realtime_tab_old_seconds_total` |                       | seconds a visible tab showed what it knew to be old                                                                                                                                                  |
| `realtime_behind_seconds`        |                       | histogram: how long a tab was marked as behind                                                                                                                                                       |
| `realtime_marks_total`           | `outcome`             | messages heard: `read` (caused a read), `merged` (a read was waiting already), `pushed` (the pod sends what has changed), `idle` (nothing on the screen is made of it), `applied` (carried its data) |
| `realtime_connects_total`        | `reason`, `transport` | connections by what ended the former one: `first`, `network`, `silence`, `return`, `rollout`, `rights`, `server`; `websocket`, `http_stream`, `sse`                                                  |
| `realtime_losses_total`          | `reason`              | the screen had to be read again: `told` (by `@resync`), `history` (away for longer than it is kept), `start` (something came between the first read and the connection)                              |

`heard` and `screen` of `realtime_fresh_seconds` come from tabs too.

**How a tab measures a way without a clock.** The clock of a computer may be wrong by minutes. Each pass brings the time of the server and how long it worked on the
answer, so the tab knows the difference of the clocks to half of the way there and back. One message of a portal in ten seconds says when it was committed, and the tab counts
its age from that. What was missed in a break does not count, nor does a hidden tab, nor the person who has made the change.

**How many tabs are open.** Connections are exact; a hidden tab may have none. So: `sockets * (1 + rate(asleep) / rate(visible + hidden))`. A tab asks its neighbours
in the browser over a `BroadcastChannel` once in the life of a pass. A tab the browser has frozen does not answer.

## Of Centrifugo itself

Those are of all portals together and are not repeated by the gate. Always with `job="realtime"`:

- `centrifugo_client_connections_inflight` by `transport`, and by pod against the limit of 5,000;
- `centrifugo_client_connections_accepted`: a crowd that comes back;
- for a closer look, not on the dashboard: `centrifugo_transport_messages_sent{frame_type="push_publication"}` and `..._sent_size` (the check of `realtime_gate_delivered_*`), `centrifugo_node_pub_sub_lag_seconds`,
  `centrifugo_node_client_connection_limit`, `centrifugo_broker_redis_pub_sub_dropped_messages`, `centrifugo_node_num_nodes`.

`centrifugo_node_num_clients` is renewed once in some seconds: take `inflight`.

## One more counter

One line in the table of `src/realtime/metrics.ts` and one where it happens:

```text
lists_shared: { kind: 'count', help: 'Lists answered by a run somebody else had asked for.', labels: [['route', OPEN]] },

count('lists_shared', 1, route)     anywhere on the server, `src/realtime/stats.ts`
sums.count('marks', 1, 'merged')    anywhere in the tab, `src/realtime/client/sums.ts`; its line in the table has `most`
```

Not in what `/access` loads (`answer.ts`, `pace.ts`): a portal without live data has them too. The gate goes out first.

## The dashboard and the alerts

`bun scripts/realtime-dashboard.ts <folder>` writes `realtime.json` (Grafana 13, VictoriaMetrics, `uid: realtime`) and `realtime-alerts.json`. They live in the repository of the
monitoring. Rows: the whole picture, how many, what is sent, how fresh, what it costs, what goes wrong.

| Alert                                        | Fires                                                  | Why this number                                                                                   |
| -------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| Живые обновления: сервер не отвечает         | `max(realtime_gate_centrifugo_up)` below 1 for 2 min   | a failover of Valkey takes 4 s, a restart of a node 2                                             |
| Живые обновления: портал теряет сообщения    | more than 20 lost in 10 min, for 5 min                 | a rollout loses a few and is over in a minute                                                     |
| Живые обновления: портал упёрся в свою долю  | any refusal by `rate` or `memory` in 10 min, for 5 min | a sound portal does not touch it                                                                  |
| Живые обновления: журнал изменений не читают | the median age above 30 s for 5 min                    | usually a quarter of a second; after ten minutes everybody reads everything                       |
| Живые обновления: очередь запросов забита    | the usual line above 80 % for 15 min                   | a shared query takes a quarter of one place of three; one that is not shared may take all of them |
| Живые обновления: мало места для соединений  | above 4,000 sockets for 10 min                         | one node has to hold them all, 5,000 at most; the edge is comfortable to about 4,000              |

All of them are `warning`: the pages work without live messages.
