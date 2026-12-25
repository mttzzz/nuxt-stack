import { createLogger } from '@mttzzz/nuxt-stack/logger/client'

const logger = createLogger('fixture')
const same = new Error('same boom')

/* Кадры каждой ошибки — в чанке приложения: брошенное из скрипта теста фильтр чужого кода отсеял бы. */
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
  /* Мимо обёрток SDK над таймерами: и до его загрузки, и после ошибка приходит событием окна. */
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
  /* Отказ, о котором вкладка молчит: такого адреса нет. */
  refused: () => useNuxtApp().callHook('app:error', createError({ statusCode: 404, message: 'no such order' })),
  /* Одна ошибка тремя дорогами. */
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
    for (let index = 0; index < 100; index += 1) void Promise.reject(new Error(`flood ${index}`))
  },
  /* Наблюдатель меняет размер того, за чем следит: браузер каждый раз шлёт окну ошибку. */
  resize() {
    const node = document.body.appendChild(document.createElement('div'))
    let width = 10
    new ResizeObserver(() => {
      if (width < 20) node.style.width = `${(width += 1)}px`
    }).observe(node)
  },
  /* Значения, которые бросают при чтении. */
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
}
