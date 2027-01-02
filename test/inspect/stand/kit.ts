/* What the stand's pages use. The function goes into the page as text, so it sees nothing of the module. */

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
  /** Once every this many milliseconds. */
  every: (ms: number, work: () => unknown) => void
  after: (ms: number, work: () => unknown) => void
  /** The network came back or the tab was opened again. */
  onReturn: (work: () => unknown) => void
  show: (id: string, html: string) => void
  get: (url: string) => Promise<Row[]>
  /** A read with a deadline: a silent server is a failure too. */
  read: (url: string) => Promise<Row[]>
  save: () => Promise<void>
  /** The page crashed: the app's error screen replaces it, and the console says nothing about it. */
  crash: (message: string) => void
  /** The build that the server names; the page's own is `own`. */
  buildId: () => Promise<string>
  items: (rows: Row[]) => string
  rows: (rows: Row[]) => string
  /** A list that reports a failure and comes back to life when the network does. */
  live: (id: string, url: string) => void
  /** The page in place of its loading screen `place`, once it has the data. */
  instead: (url: string) => void
  /** A form that cannot be submitted twice. */
  form: (send: () => Promise<void>) => void
  /** The `open` button shows and hides the window; `byEscape: false`: Escape does not close it. */
  popover: (html: string, options?: { byEscape: boolean }) => void
  /** One tooltip for all bare icons, as the package has it. */
  hints: () => void
  /** The button opens a popup that follows it, as floating-ui places one. */
  anchored: (id: string, html: string) => void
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

  function instead(url: string): void {
    let isRead = false
    const load = async (): Promise<void> => {
      if (isRead) return
      const rows = await read(url).catch(() => undefined)
      if (rows === undefined) return
      isRead = true
      show('place', `<h1>Отчёт за неделю</h1><p>Отгрузки по складам.</p><ul>${items(rows)}</ul>`)
    }
    void load()
    addEventListener('online', () => void load())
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

  function hints(): void {
    const tooltip = document.createElement('div')
    tooltip.role = 'tooltip'
    tooltip.style.cssText = 'position:fixed;pointer-events:none;background:#fff'
    document.addEventListener('pointerover', ({ target, pointerType }) => {
      const icon = (target as Element).closest('button')
      const words = icon?.innerText.trim() ?? ''
      if (pointerType === 'touch' || !icon || (/\p{L}/u.test(words) && !icon.querySelector('span')))
        return tooltip.remove()
      const { left, bottom } = icon.getBoundingClientRect()
      Object.assign(tooltip.style, { left: `${left}px`, top: `${bottom + 4}px` })
      tooltip.textContent = icon.ariaLabel ?? words
      document.body.append(tooltip)
    })
  }

  function anchored(id: string, html: string): void {
    const holder = document.body.appendChild(document.createElement('div'))
    const place = (): void => {
      const box = $(id).getBoundingClientRect()
      const popper = holder.querySelector<HTMLElement>('[data-reka-popper-content-wrapper]')
      if (popper) Object.assign(popper.style, { position: 'fixed', left: `${box.left}px`, top: `${box.bottom + 4}px` })
    }
    on(id, 'click', () => {
      holder.innerHTML = `<div data-reka-popper-content-wrapper>${html}</div>`
      place()
    })
    addEventListener('resize', place)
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
      instead,
      form,
      popover,
      hints,
      anchored,
      cardList,
    } satisfies Kit,
    useNuxtApp: () => ({
      payload,
      $router: {
        /* `/старый => /новый`: a route with a redirect. */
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
