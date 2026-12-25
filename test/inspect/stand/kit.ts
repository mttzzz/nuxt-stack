/* То, чем пользуются страницы стенда. Функция уезжает в страницу текстом, поэтому из модуля ей ничего не видно. */

export interface Row {
  id: number
  name: string
}

export interface Kit {
  $: (id: string) => HTMLInputElement
  on: <Type extends keyof HTMLElementEventMap>(
    id: string,
    type: Type,
    react: (event: HTMLElementEventMap[Type]) => unknown,
  ) => void
  /** Раз в столько миллисекунд. */
  every: (ms: number, work: () => unknown) => void
  after: (ms: number, work: () => unknown) => void
  /** Сеть вернулась или вкладку снова открыли. */
  onReturn: (work: () => unknown) => void
  show: (id: string, html: string) => void
  get: (url: string) => Promise<Row[]>
  /** Чтение со сроком: молчащий сервер — тоже сбой. */
  read: (url: string) => Promise<Row[]>
  save: () => Promise<void>
  /** Страница упала: вместо неё — экран ошибки приложения, и в консоли об этом ни слова. */
  crash: (message: string) => void
  /** Сборка, которую называет сервер; своя — `own`. */
  buildId: () => Promise<string>
  items: (rows: Row[]) => string
  rows: (rows: Row[]) => string
  /** Список, который говорит о сбое и оживает вместе с сетью. */
  live: (id: string, url: string) => void
  /** Форма, которую не отправить дважды. */
  form: (send: () => Promise<void>) => void
  /** Кнопка `open` показывает и прячет окно; `byEscape: false` — Escape его не закрывает. */
  popover: (html: string, options?: { byEscape: boolean }) => void
  /**
   * A list whose search is not in the address, and a card behind every row, as in an application: the address changes, the page is not loaded
   * again. `isKept` — the query is there after the way back.
   */
  cardList: (options: { isKept: boolean }) => void
}

declare global {
  var kit: Kit
}

export function installKit(routes: string[]): void {
  const $ = (id: string): HTMLInputElement => document.querySelector<HTMLInputElement>(`#${id}`)!
  const on: Kit['on'] = (id, type, react) => $(id).addEventListener(type, (event) => void react(event))
  const show = (id: string, html: string): void => {
    $(id).innerHTML = html
  }

  async function get(url: string): Promise<Row[]> {
    const response = await fetch(url)
    if (!response.ok) throw new Error(String(response.status))
    return response.json()
  }

  const read = (url: string): Promise<Row[]> =>
    Promise.race([
      get(url),
      new Promise<never>((_, refuse) => {
        setTimeout(() => refuse(new Error('срок')), 20_000)
      }),
    ])

  async function save(): Promise<void> {
    const { ok, status } = await fetch('/api/save', { method: 'POST', body: '{}' })
    if (!ok) throw new Error(String(status))
  }

  const payload: { error?: { statusCode: number; message: string } } = {}
  function crash(message: string): void {
    payload.error = { statusCode: 500, message }
    document.body.innerHTML = '<main><h1>Что-то пошло не так</h1><p>Попробуйте позже.</p></main>'
  }

  async function buildId(): Promise<string> {
    const { id }: { id: string } = await (await fetch('/_nuxt/builds/latest.json')).json()
    return id
  }

  const items = (rows: Row[]): string => rows.map(({ name }) => `<li>${name}</li>`).join('')

  function live(id: string, url: string): void {
    let isRead = false
    const load = async (): Promise<void> => {
      try {
        show(id, items(await read(url)))
        isRead = true
      } catch {
        show(id, '<li role="alert">Не удалось загрузить. <button>Повторить</button></li>')
      }
    }
    void load()
    addEventListener('online', () => {
      if (!isRead) void load()
    })
  }

  function form(send: () => Promise<void>): void {
    let isBusy = false
    const submit = async (): Promise<void> => {
      if (isBusy) return
      isBusy = true
      $('said').textContent = ''
      await send()
      isBusy = false
    }
    on('form', 'submit', (event) => {
      event.preventDefault()
      return submit()
    })
  }

  function popover(html: string, { byEscape } = { byEscape: true }): void {
    on('open', 'click', () => show('place', $('place').innerHTML ? '' : html))
    document.addEventListener('keydown', ({ key }) => {
      if (byEscape && key === 'Escape') show('place', '')
    })
  }

  function cardList({ isKept }: { isKept: boolean }): void {
    const home = location.pathname
    const main = document.querySelector('main')!
    let query = ''
    async function list(): Promise<void> {
      main.innerHTML =
        '<h1>Клиенты города</h1><input id="search" type="search" placeholder="Поиск клиента"><table><tbody id="rows"></tbody></table>'
      const search = $('search')
      search.value = isKept ? query : ''
      search.addEventListener('input', () => {
        query = search.value
        void load()
      })
      await load()
    }
    let isRead = false
    async function load(): Promise<void> {
      try {
        const rows = await read(`/api/table?q=${encodeURIComponent($('search').value)}`)
        show('rows', rows.map(({ id, name }) => `<tr><td>${id}</td><td>${name}</td></tr>`).join(''))
        isRead = true
      } catch {
        isRead = false
        show('rows', '<tr><td role="alert">Не удалось загрузить</td></tr>')
      }
    }
    addEventListener('online', () => {
      if (!isRead && document.querySelector('#search')) void load()
    })
    main.addEventListener('click', ({ target }) => {
      if (!(target as Element).closest('tbody tr')) return
      history.pushState({}, '', `${home}/card`)
      main.innerHTML = '<h1>Карточка клиента</h1><p>Договор и адрес.</p>'
    })
    addEventListener('popstate', () => void list())
    void list()
  }

  const matched = (path: string): { path: string }[] =>
    routes
      .filter((route) => new RegExp(`^${route.replaceAll(/:\w+\(\)/gu, '[^/]+')}$`, 'u').test(path.split('?')[0]!))
      .map((route) => ({ path: route }))

  Object.assign(globalThis, {
    kit: {
      $,
      on,
      every: (ms: number, work: () => unknown) => void setInterval(() => void work(), ms),
      after: (ms: number, work: () => unknown) => void setTimeout(() => void work(), ms),
      onReturn(work: () => unknown) {
        document.addEventListener('visibilitychange', () => void work())
        addEventListener('online', () => void work())
      },
      show,
      get,
      read,
      save,
      crash,
      buildId,
      items,
      rows: (rows: Row[]) => rows.map(({ id, name }) => `<tr><td>${id}</td><td>${name}</td></tr>`).join(''),
      live,
      form,
      popover,
      cardList,
    } satisfies Kit,
    useNuxtApp: () => ({
      payload,
      $router: {
        /* `/старый => /новый` — маршрут с переадресацией. */
        getRoutes: () =>
          routes.map((route) => {
            const [path, redirect] = route.split(' => ')
            return { path, redirect }
          }),
        resolve: (path: string) => ({ matched: matched(path) }),
        currentRoute: { value: { matched: matched(location.pathname) } },
        push: (path: string) => {
          location.href = path
        },
      },
    }),
  })
}
