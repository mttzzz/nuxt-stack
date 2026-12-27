/* The writes of the portals: kept for the test, made slow or failing by `?delay=`, `?fail` or `window.fixture`. */

export const control = { delay: 0, isFailing: false, writes: [] as { name: string; args: unknown[] }[] }

const query = new URLSearchParams(location.search)
control.delay = Number(query.get('delay') ?? 0)
control.isFailing = query.has('fail')
Object.assign(globalThis, { fixture: control })

export const write =
  <Args extends unknown[]>(name: string, apply: (...args: Args) => void = () => {}) =>
  async (...args: Args): Promise<void> => {
    control.writes.push({ name, args })
    if (control.delay > 0) await new Promise((resolve) => setTimeout(resolve, control.delay))
    if (control.isFailing) throw new Error('refused')
    apply(...args)
  }
