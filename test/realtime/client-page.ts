import { jest } from 'bun:test'

import type { Clock } from '../../src/realtime/client/rereads.ts'

/* What the units of the tab ask of a page and of time: an hour of sleep passes in one line. */

const START = Date.UTC(2026, 0, 1)

export function startPage() {
  const page = { visibilityState: 'visible' }
  const document = Object.assign(new EventTarget(), page)
  const window = new EventTarget()
  const requestAnimationFrame = (draw: () => void) => setTimeout(draw, 16)
  Object.assign(globalThis, { document, window, requestAnimationFrame })
  jest.useFakeTimers()
  let at = START
  const luck = { part: 0.5 }
  const clock: Clock = { now: () => at, random: () => luck.part }

  async function settle(): Promise<void> {
    for (let turn = 0; turn < 30; turn += 1) await Promise.resolve()
  }

  return {
    clock,
    luck,
    window,
    document,
    emit: (target: EventTarget, type: string) => target.dispatchEvent(new Event(type)),
    show(isShown: boolean) {
      document.visibilityState = isShown ? 'visible' : 'hidden'
      document.dispatchEvent(new Event('visibilitychange'))
    },
    /** Time passes, and the timers with it. */
    async pass(ms: number) {
      for (let left = ms; left > 0; left -= 10) {
        const step = Math.min(left, 10)
        at += step
        jest.advanceTimersByTime(step)
        await settle()
      }
    },
    /** The computer sleeps: the wall clock goes on, the timers stand still. */
    sleep(ms: number) {
      at += ms
    },
    settle,
    stop() {
      jest.useRealTimers()
      Reflect.deleteProperty(globalThis, 'document')
      Reflect.deleteProperty(globalThis, 'window')
      Reflect.deleteProperty(globalThis, 'requestAnimationFrame')
    },
  }
}
