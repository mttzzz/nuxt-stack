import { createLogger } from '@mttzzz/nuxt-stack/logger/client'

import { importQuietly } from '../node_modules/@mttzzz/nuxt-stack/src/sentry/runtime/utils/quiet-import.ts'

const logger = createLogger('fixture')
const same = new Error('same boom')

class Order {
  constructor(shouldFail = false) {
    if (shouldFail) throw new RangeError('constructor boom')
  }
  async pay(): Promise<void> {
    await Promise.resolve()
    throw new RangeError('method boom')
  }
}
const settle = async (): Promise<void> => {
  await new Order().pay()
}

/* The frames of every error are in the app chunk: the third-party code filter would drop one thrown from the test script. */
export const scenarios: Record<string, () => unknown> = {
  detached: () =>
    setTimeout(() => {
      throw new RangeError('detached boom')
    }),
  noise() {
    console.error('project noise')
    void fetch('/unreachable')
    void Promise.reject(new TypeError('Failed to fetch dynamically imported module: https://cdn.example.com/x.js'))
  },
  logged: () => logger.error('save failed', { error: 'quota exceeded' }),
  console: () => console.warn('raw warning'),
  uncaught: () =>
    queueMicrotask(() => {
      throw new RangeError('uncaught boom', { cause: new TypeError('the cause') })
    }),
  'uncaught-text'() {
    const node = document.createElement('i')
    node.onclick = () => {
      throw 'uncaught text'
    }
    node.click()
  },
  rejected: () => void Promise.reject(new RangeError('rejected boom')),
  'rejected-text': () => void Promise.reject('rejected text'),
  'rejected-object': () => void Promise.reject({ message: 'no wallet', code: 4900 }),
  'rejected-event': () => void Promise.reject(new Event('failed')),
  'rejected-response': () => void Promise.reject(new Response()),
  hook: () => useNuxtApp().callHook('app:error', new SyntaxError('hook boom')),
  'logged-error': () => logger.warn('mail is late', { id: 7 }, new URIError('smtp boom')),
  'console-error': () => console.error('library says', new EvalError('printed boom')),
  'console-fields': () => console.error('library says', { code: 7 }, 42),
  /* A failure the tab stays silent about: there is no such address. */
  refused: () => useNuxtApp().callHook('app:error', createError({ statusCode: 404, message: 'no such order' })),
  /* One error by three routes. */
  echoed() {
    const error = new Error('echoed boom')
    console.error('library says', error)
    logger.error('save failed', error)
    void Promise.reject(error)
  },
  same: () => void Promise.reject(same),
  repeated: () => {
    for (let index = 0; index < 3; index += 1) void Promise.reject(new Error('repeated boom'))
  },
  /* Every row of a table throws two errors, and each comes by two roads. */
  table: async () => {
    for (let row = 0; row < 50; row += 1) {
      for (const error of [new RangeError('bad date'), new TypeError('bad price')]) {
        await useNuxtApp().callHook('app:error', error)
        console.error('render function', error)
      }
    }
  },
  /* 150 KB of events at once. */
  heavy: () => {
    for (let index = 0; index < 30; index += 1) void Promise.reject(new Error(`heavy ${index} ${'x'.repeat(4900)}`))
  },
  getter: () =>
    useNuxtApp().callHook(
      'app:error',
      Object.defineProperty({}, 'code', {
        enumerable: true,
        get() {
          throw new Error('do not read')
        },
      }),
    ),
  'hook-text': () => useNuxtApp().callHook('app:error', 'thrown text'),
  /* A new error every time. */
  fresh: () => void Promise.reject(new Error(`fresh ${performance.now()}`)),
  flood: () => {
    for (let index = 0; index < 150; index += 1) void Promise.reject(new Error(`flood ${index}`))
  },
  /* The observer resizes what it observes: the browser sends an error to window every time. */
  resize() {
    const node = document.body.appendChild(document.createElement('div'))
    let width = 10
    new ResizeObserver(() => {
      if (width < 20) node.style.width = `${(width += 1)}px`
    }).observe(node)
  },
  /* Values that throw when read. */
  hostile() {
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()
    const loop: Record<string, unknown> = {}
    loop.self = loop
    const broken = Object.assign(new Error('broken'), { message: loop })
    logger.error('hostile proxy', proxy)
    logger.error('hostile error', broken)
    console.warn(proxy)
    console.error(broken)
    Object.assign(window, { survived: true })
  },
  secret: () =>
    logger.error('login failed', { password: 'FIELD-SECRET', error: 'postgresql://app:TEXT-SECRET@db/app' }),
  later: () => import('./later.ts'),
  /* A file the page works without. */
  quiet: () => void importQuietly(() => import('./quiet.ts')).catch(() => performance.mark('quiet failed')),
  /* Shapes of errors and of stacks: what the event of each looks like is told in tab.test.ts. */
  constructed: () => queueMicrotask(() => new Order(true)),
  async: () => void settle(),
  'in-native': () =>
    queueMicrotask(() =>
      [1].forEach(() => {
        throw new RangeError('native boom')
      }),
    ),
  causes() {
    let error = new Error('cause 9', { cause: 'text' })
    for (let depth = 8; depth > 0; depth -= 1) error = new RangeError(`cause ${depth}`, { cause: error })
    void Promise.reject(error)
  },
  aggregate: () =>
    void Promise.reject(
      new AggregateError(
        [new RangeError('first'), 'not an error', new TypeError('second', { cause: new URIError('deep') })],
        'all failed',
      ),
    ),
  'dom-native': () => queueMicrotask(() => document.querySelector('!!')),
  'dom-made': () => void Promise.reject(new DOMException('no such device', 'NotFoundError')),
  'message-lines': () =>
    void Promise.reject(
      new RangeError("select created_at\n    at time zone 'UTC'\nfrom orders\nsave@https://cdn.example.com/a.js:1:2"),
    ),
  'no-message': () => void Promise.reject(new RangeError()),
  long: () => void Promise.reject(new RangeError('x'.repeat(3000))),
  'rejected-holder': () => void Promise.reject({ code: 7, error: new RangeError('held boom') }),
  'rejected-nothing': () => void Promise.reject(undefined),
  'no-stack': () => void Promise.reject(Object.assign(new RangeError('stackless boom'), { stack: undefined })),
  /* The list of the fixture silences the failure itself: a project that catches one still tells of it. */
  'unreachable-logged': () =>
    fetch('/unreachable?token=QUERY-SECRET').catch((cause: unknown) => {
      logger.error('no answer', new Error('no answer', { cause }))
    }),
  'rejected-worker': () => void Promise.reject(new ErrorEvent('error', { message: 'worker is gone' })),
  'rejected-hard': () => void Promise.reject(new RangeError('left boom')),
  /* It speaks whenever it is read. */
  talking() {
    const talker = {
      get word() {
        console.error('read again', talker)
        return 'said'
      },
    }
    logger.error('talking', talker)
  },
  /* Everything an argument may hold. */
  odd() {
    const loop: Record<string, unknown> = { name: 'loop' }
    loop.self = loop
    let deep: object = { end: true }
    for (let depth = 0; depth < 12; depth += 1) deep = { deep }
    const throwing = Object.defineProperty({ fine: 1 }, 'bad', {
      enumerable: true,
      get() {
        throw new Error('do not read')
      },
    })
    logger.error('odd', {
      loop,
      deep,
      throwing,
      node: document.querySelector('button'),
      page: [window, document],
      call: settle,
      mark: Symbol('mark'),
      big: 12n,
      numbers: [Number.NaN, Infinity, 1.5],
      nothing: [undefined, null],
      day: new Date(0),
      component: Reflect.get(window, 'component'),
      order: new Order(),
      map: new Map([['a', 1]]),
      inner: Object.assign(new TypeError('inner boom', { cause: new Error('why') }), { code: 7 }),
      text: 'y'.repeat(9000),
      event: new CustomEvent('ping', { detail: { id: 7 } }),
      list: Array.from({ length: 100_000 }, (_item, id) => ({ id })),
    })
  },
  /* What a person did before the error. */
  async path() {
    console.log('opened', { id: 7 })
    await fetch('/api/flush?token=QUERY-SECRET&page=2', { method: 'post' })
    await fetch('/api/refuse')
    await fetch(new Request('/unreachable')).catch(() => undefined)
    for (const address of ['/api/flush', '/unreachable']) {
      await new Promise((resolve) => {
        const request = new XMLHttpRequest()
        request.onloadend = resolve
        request.open('POST', address)
        request.send()
      })
    }
    history.pushState(history.state, '', '/other?page=2#part')
    history.replaceState(history.state, '', '/other?page=3')
    throw new RangeError('path boom')
  },
}
