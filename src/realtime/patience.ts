/* WHO WAITS FOR WHOM. Whoever waits is more patient than the one it waits for: one that gives up earlier asks again for work that is still
   being done, and a slow Centrifugo would get the more of it the slower it is. `gate-patience.test.ts` holds the order.

     a pass of the reader        ├─ deliver ───────────────────────────────┤├─ marks to `all` ───┤    7.5 s; its transaction may live for 10
     `deliver`                   ├─ call ──────────────┤├─ call ───────────┤                         5 s: what is lost is said again, by its key
     a call to the gate          ├─────────────────────┤                                             2.5 s
     the gate with that call     ├─────────────────┤                                                 2 s
     an answer of Centrifugo     ├─ 0.4 ─┬─────────┤     not given up after 0.4 s: another attempt goes beside it, the first to answer wins

   A frame of a stream may be waited for by a more hurried caller: `gateFor` keeps the gate behind it, and from 1 s on there is time for the
   other attempt too.

   Apart from it: a request of a person is held by `tell` for 0.15 s and goes on, and a question worth nothing later waits for 1 s. */

export const WAIT_MS = 150
/** `token`, `positions`, `present`: somebody stands and waits. */
export const QUESTION_MS = 1_000

export const ATTEMPT_MS = 400
export const GATE_MS = 2_000
export const CALL_MS = 2_500
/** The way to the gate and back. */
export const WAY_MS = 150
export const gateFor = (ms: number): number => Math.min(GATE_MS, ms - WAY_MS)
export const DELIVER_MS = 5_000
export const PASS_MS = DELIVER_MS + CALL_MS
export const PASS_HELD_MS = 10_000
