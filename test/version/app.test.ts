import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'

import { type Browser, chromium } from 'playwright-core'

import { until } from '../deploy-guard/helpers/app.ts'
import { buildAll, type Flags, type Fleet, openTab, poll, settle, startFleet, type Tab } from './helpers/fleet.ts'

/* Production builds of the fixture and Chromium: what a person with an open tab would see during and after a rollout. */

setDefaultTimeout(60_000)

let browser: Browser
let fleet: Fleet
let noCdn: Fleet
const tabs: Tab[] = []

beforeAll(async () => {
  await buildAll()
  ;[browser, fleet, noCdn] = await Promise.all([
    chromium.launch(),
    startFleet({ withCdn: true }),
    startFleet({ withCdn: false }),
  ])
}, 180_000)

afterAll(async () => {
  await Promise.all([browser?.close(), fleet?.stop(), noCdn?.stop()])
})

beforeEach(() => {
  fleet.reset()
  noCdn.reset()
})

afterEach(async () => {
  await Promise.all(tabs.splice(0).map((tab) => tab.page.context().close()))
})

async function open(path = '/', flags: Flags = {}, from = fleet): Promise<Tab> {
  const tab = await openTab(browser, from, path, flags)
  tabs.push(tab)
  return tab
}

/** The rollout is done, and the tab already knows about it. */
async function learn(tab: Tab): Promise<void> {
  fleet.deploy('b')
  await poll(tab, fleet)
  await until(() => tab.count('notify') === 1, 'о новой сборке не сказали')
}

async function loaded(tab: Tab, documents: number): Promise<void> {
  await until(() => tab.documents.length === documents, `документов: ${tab.documents.join(' ')}`)
  await tab.see('release')
}

const release = (tab: Tab) => tab.page.getByTestId('release').textContent()

describe('опрос', () => {
  test('первый опрос не удался → следующий всё равно находит новую сборку', async () => {
    const tab = await open()
    fleet.failures = 1
    await poll(tab, fleet, { probes: false })
    fleet.deploy('b')
    expect(tab.count('notify')).toBe(0)

    await poll(tab, fleet)

    await tab.see('update')
    expect(tab.count('notify')).toBe(1)
    /* The hook that projects using Nuxt's polling listen to. */
    expect(tab.count('manifest')).toBe(1)
    expect(tab.documents).toEqual(['/'])

    /* The project has been told — there is nothing more to ask. */
    const asked = fleet.latestRequests
    await tab.pass(120_000)
    await settle()
    expect(fleet.latestRequests).toBe(asked)
  })

  test('в фоновой вкладке не опрашивает; на возврате — сразу, но не чаще раза в 15 с', async () => {
    const tab = await open('/', { hidden: true })
    await tab.pass(180_000)
    await settle()
    expect(fleet.latestRequests).toBe(0)

    await tab.show(true)
    await until(() => fleet.latestRequests === 1, 'на возврате не проверила')

    await tab.show(false)
    await tab.pass(5000)
    await tab.show(true)
    await settle()
    expect(fleet.latestRequests).toBe(1)

    await tab.show(false)
    await tab.pass(11_000)
    await tab.show(true)
    await until(() => fleet.latestRequests === 2, 'после паузы не проверила')
  })

  test('пока поды отвечают по-разному или CDN впереди них — ни тоста, ни перезагрузки', async () => {
    const tab = await open()
    /* The rollout publishes `latest.json` before the pods. */
    fleet.latest = 'b'
    await poll(tab, fleet)
    fleet.probes = ['a', 'b']
    await poll(tab, fleet)
    /* Nuxt's own polling would report the build after an hour, without asking the pods. */
    fleet.probes = ['a']
    await tab.page.clock.fastForward(3_600_000)
    await settle()
    expect(tab.count('notify')).toBe(0)
    expect(tab.count('manifest')).toBe(0)

    await tab.click('/about')
    await tab.see('about')
    expect(tab.documents).toEqual(['/'])

    await tab.click('home')
    fleet.probes = undefined
    fleet.documents = ['b']
    await poll(tab, fleet)
    await until(() => tab.count('notify') === 1, 'поды сошлись, а о сборке не сказали')
  })

  test('без CDN `latest.json` берётся со своего origin', async () => {
    const tab = await open('/', {}, noCdn)
    noCdn.deploy('b')

    await poll(tab, noCdn)

    await tab.see('update')
    expect(noCdn.latestRequests).toBe(1)
  })
})

describe('a tab nobody has looked at', () => {
  const HOUR = 3_600_000
  /* The dice of the spread always fall the right way. */
  const always = (tab: Tab): Promise<void> =>
    tab.page.evaluate(() => {
      Math.random = () => 0
    })
  /** Half a day later, hidden for a quarter of an hour and one tick more. */
  async function forget(tab: Tab): Promise<void> {
    await always(tab)
    await tab.page.clock.fastForward(12 * HOUR)
    await tab.show(false)
    await tab.page.clock.fastForward(15 * 60_000)
    await tab.pass(60_000)
  }

  test('half a day old, it loads the new build out of sight', async () => {
    const tab = await open()
    fleet.deploy('b')
    await forget(tab)
    await loaded(tab, 2)
    expect(await release(tab)).toBe('b')
  })

  test('a young one, one just hidden, one in sight and one without a new build stay', async () => {
    const [young, justHidden, inSight, current] = [await open(), await open(), await open(), await open()]
    await forget(current)
    /* Its question is answered before the rollout. */
    await settle()
    fleet.deploy('b')
    await always(young)
    await young.show(false)
    await young.page.clock.fastForward(11 * HOUR)
    await young.pass(120_000)
    await always(justHidden)
    await justHidden.page.clock.fastForward(12 * HOUR)
    await justHidden.show(false)
    await justHidden.pass(5 * 60_000)
    await always(inSight)
    await inSight.page.clock.fastForward(13 * HOUR)
    await inSight.pass(120_000)
    await settle()
    for (const tab of [young, justHidden, inSight, current]) expect(tab.documents).toEqual(['/'])
  })

  test('something typed, an open window, a refusal of the project: it stays', async () => {
    const [typed, opened, refused] = [await open(), await open(), await open()]
    await typed.page.locator('input').first().fill('Черновик')
    await opened.page.evaluate(() =>
      document.body.append(Object.assign(document.createElement('div'), { role: 'dialog' })),
    )
    /* What was ticked belongs to the former page: on this one only `canReload` stands in the way. */
    await refused.page.getByTestId('busy').check()
    await refused.click('/about')
    await refused.see('about')
    fleet.deploy('b')
    for (const tab of [typed, opened, refused]) await forget(tab)
    await settle()
    for (const tab of [typed, opened, refused]) expect(tab.documents).toEqual(['/'])
    expect(refused.reports).toContain('asked:hidden')
  })

  test('woken without a network it does not load: the page would be lost', async () => {
    const tab = await open()
    await learn(tab)
    await tab.page.route(tab.page.url(), (route) =>
      route.request().method() === 'HEAD' ? route.abort('internetdisconnected') : route.fallback(),
    )
    await forget(tab)
    await settle()
    expect(tab.documents).toEqual(['/'])
  })
})

/** Which pages of this kind were rendered, in order and in which build. */
const setups = (tab: Tab, page: string) => tab.reports.filter((event) => event.startsWith(`${page}-setup`))

describe('переход на другую страницу', () => {
  test('query и hash не перезагружают; другой путь — полной загрузкой, и страница запрашивает данные один раз', async () => {
    const tab = await open()
    await learn(tab)

    await tab.page.getByTestId('search').pressSequentially('abc')
    await tab.click('panel')
    await until(() => tab.path() === '/?q=abc&panel=7#list', `адрес: ${tab.path()}`)
    expect(tab.documents).toEqual(['/'])
    expect(tab.count('asked:navigation')).toBe(0)

    await tab.click('/about')
    await loaded(tab, 2)
    await tab.see('about')

    expect(tab.documents).toEqual(['/', '/about'])
    expect(await release(tab)).toBe('b')
    /* The old document did not render the new page and did not send its requests. */
    expect(setups(tab, 'about')).toEqual(['about-setup:b'])
    expect(fleet.aboutRequests).toBe(1)
  })

  test('отменённый гардом переход ничего не меняет: следующий при canReload false — обычный', async () => {
    const tab = await open('/dirty')
    await tab.page.getByTestId('value').pressSequentially('правка')
    await learn(tab)
    tab.accept = false
    await tab.click('leave')
    await until(() => tab.dialogs.length === 1, 'гард ухода не спросил')

    await tab.page.getByTestId('busy').check()
    tab.accept = true
    await tab.click('leave')
    await tab.see('about')
    await settle()

    expect(tab.documents).toEqual(['/dirty'])
  })

  test('без sessionStorage: переход — полной загрузкой, а после ошибки отрисовки — только notify', async () => {
    const tab = await open('/', { noStorage: true })
    fleet.deploy('b')

    await tab.click('loader error')
    await until(() => tab.count('notify') === 1, 'о новой сборке не сказали')
    await settle()
    expect(tab.documents).toEqual(['/'])

    await tab.click('/about')
    await loaded(tab, 2)
  })

  test('без deploy guard: поды называют сборку, поиск в адресе не перезагружает, другой путь — полной загрузкой', async () => {
    fleet.documents = ['bare']
    const head = await fetch(fleet.url, { method: 'HEAD' })
    expect(head.headers.get('x-app-build-id')).toBe('release-a')
    const tab = await open('/')
    fleet.deploy('b')
    await poll(tab, fleet)
    await until(() => tab.count('notify') === 1, 'о новой сборке не сказали')

    await tab.click('panel')
    await until(() => tab.path() === '/?panel=7#list', `адрес: ${tab.path()}`)
    await settle()
    expect(tab.documents).toEqual(['/'])

    await tab.click('/about')
    await loaded(tab, 2)
    expect(await release(tab)).toBe('b')
  })

  test('вложенная и соседняя по параметру страницы в старом документе тоже не рисуются', async () => {
    const nested = await open()
    const sibling = await open()
    await sibling.page.getByTestId('busy').check()
    fleet.deploy('b')
    await poll(nested, fleet)
    await poll(sibling, fleet)
    await until(() => nested.count('notify') === 1 && sibling.count('notify') === 1, 'о сборке не сказали')

    await nested.click('/section/details')
    await loaded(nested, 2)
    await nested.see('details')
    await sibling.click('/card/1')
    await sibling.see('card')
    await sibling.page.getByTestId('busy').uncheck()
    await sibling.click('next card')
    await loaded(sibling, 2)
    await sibling.see('card')

    expect(setups(nested, 'section')).toEqual(['section-setup:b'])
    expect(setups(sibling, 'card')).toEqual(['card-setup:a:1', 'card-setup:b:2'])
  })

  test('Chromium до 103 (без `AbortSignal.timeout`) узнаёт о выкатке и переходит полной загрузкой', async () => {
    const tab = await open('/', { oldBrowser: true })
    /* Without this the test proves nothing: fake timers have once already brought back what had been removed. */
    expect(await tab.page.evaluate(() => typeof AbortSignal.timeout)).toBe('undefined')
    await learn(tab)

    await tab.click('/about')
    await loaded(tab, 2)
    await tab.see('about')

    expect(await release(tab)).toBe('b')
  })

  test('canReload отвечает false → переход обычный, состояние на месте; спрашивают снова на следующем', async () => {
    const tab = await open()
    await learn(tab)
    await tab.page.getByTestId('draft').fill('черновик')
    await tab.page.getByTestId('busy').check()

    await tab.click('/about')
    await tab.see('about')
    expect(tab.documents).toEqual(['/'])
    expect(await tab.page.getByTestId('draft').inputValue()).toBe('черновик')
    expect(tab.count('asked:navigation')).toBe(1)

    await tab.page.getByTestId('busy').uncheck()
    await tab.click('home')
    await loaded(tab, 2)
    expect(await tab.page.getByTestId('draft').inputValue()).toBe('')
  })

  test('идёт запись, о которой сказал проект → «Обновить» ждёт её конца, переход обычный', async () => {
    const tab = await open('/', { noCanReload: true, isSaving: true })
    await learn(tab)
    await tab.page.getByTestId('busy').check()

    await tab.page.getByTestId('update').click()
    await until(() => tab.count('reload:false') === 1, 'кнопка не сказала, что идёт запись')
    await tab.click('/about')
    await tab.see('about')
    await tab.pass(5000)
    await settle()
    expect(tab.documents).toEqual(['/'])

    await tab.page.getByTestId('busy').uncheck()
    await tab.pass(1000)
    await loaded(tab, 2)
    expect(await release(tab)).toBe('b')
  })

  /** Holds the page's writes until they are answered; answers one at a time, in order. */
  async function holdSaves(tab: Tab) {
    const waiting: ((status: number) => void)[] = []
    await tab.page.route('**/api/save', async (route) => {
      const { promise, resolve } = Promise.withResolvers<number>()
      waiting.push(resolve)
      await route.fulfill({ status: await promise, json: {} }).catch(() => {})
    })
    return {
      arrived: (count: number) => until(() => waiting.length === count, 'запись не ушла'),
      answer: (index: number, status = 200) => waiting[index]!(status),
    }
  }

  test('запись через `$fetch` в пути → «Обновить» её не обрывает и загружает сама, когда та кончится', async () => {
    const tab = await open('/', { noCanReload: true })
    const saves = await holdSaves(tab)
    await learn(tab)
    await tab.click('save')
    await saves.arrived(1)

    await tab.page.getByTestId('update').click()
    await until(() => tab.count('reload:false') === 1, 'кнопка не сказала, что идёт запись')
    await tab.click('/about')
    await tab.see('about')
    await tab.pass(5000)
    /* The second step of the same operation goes out right after the response to the first. */
    saves.answer(0)
    await settle()
    await tab.click('save')
    await saves.arrived(2)
    await tab.pass(5000)
    await settle()
    expect(tab.documents).toEqual(['/'])

    saves.answer(1)
    await settle()
    await tab.pass(1000)
    await loaded(tab, 2)
    expect(await release(tab)).toBe('b')
    expect(tab.count('refused')).toBe(0)
  })

  test('запись не удалась → страница с набранным на месте, обновить предлагают снова', async () => {
    const tab = await open('/', { noCanReload: true })
    const saves = await holdSaves(tab)
    await learn(tab)
    await tab.click('save')
    await saves.arrived(1)
    await tab.page.getByTestId('update').click()

    saves.answer(0, 500)
    await until(() => tab.count('refused') === 1, 'страница не узнала об отказе')
    await tab.pass(1000)
    await until(() => tab.count('notify') === 2, 'второй раз не предложили')
    await settle()
    expect(tab.documents).toEqual(['/'])

    await tab.page.getByTestId('update').click()
    await loaded(tab, 2)
    expect(await release(tab)).toBe('b')
  })

  test('чтение и `keepalive` перезагрузку не держат', async () => {
    const tab = await open('/', { noCanReload: true })
    const saves = await holdSaves(tab)
    await learn(tab)
    await tab.click('save in passing')
    await saves.arrived(1)
    await tab.page.evaluate(() => void fetch('/api/about?delay=3000'))
    await tab.page.getByTestId('update').click()
    await until(() => tab.count('reload:true') === 1, 'кнопка чего-то ждёт')
    await loaded(tab, 2)
    expect(await release(tab)).toBe('b')
  })

  test('гард ухода спрашивает один раз: «Остаться» сохраняет набранное, «Уйти» перезагружает без второго вопроса', async () => {
    const tab = await open('/dirty')
    await tab.page.getByTestId('value').pressSequentially('правка')
    await learn(tab)

    tab.accept = false
    await tab.click('leave')
    await until(() => tab.dialogs.length === 1, 'гард ухода не спросил')
    await settle()
    expect(tab.documents).toEqual(['/dirty'])
    expect(await tab.page.getByTestId('value').inputValue()).toBe('правка')

    /* The new page's chunk takes a long time: the old page stays in place to the end. */
    const chunk = await chunkOf(tab, 'about-setup:')
    tab.accept = true
    await tab.click('leave')
    await chunk.requested
    await settle()
    expect(tab.documents).toEqual(['/dirty'])
    chunk.release()
    await loaded(tab, 2)
    await tab.see('about')

    expect(tab.dialogs).toEqual(['confirm', 'confirm'])
    expect(tab.documents).toEqual(['/dirty', '/about'])
    expect(setups(tab, 'about')).toEqual(['about-setup:b'])
    expect(fleet.aboutRequests).toBe(1)
  })

  test('чужой beforeunload на всё приложение и «Остаться» → документ на месте и страница видна', async () => {
    const tab = await open('/', { appGuard: true })
    await learn(tab)
    /* The browser shows the dialog only for a page that has been interacted with. */
    await tab.page.getByTestId('draft').fill('черновик')

    tab.accept = false
    await tab.click('/about')
    await until(() => tab.dialogs.includes('beforeunload'), 'браузер не спросил')
    await tab.pass(6000)
    await tab.see('about')

    expect(tab.documents).toEqual(['/'])
    expect(await release(tab)).toBe('a')
    expect(await tab.page.getByTestId('draft').inputValue()).toBe('черновик')
  })

  test('опрос Nuxt выключен проектом: без canReload и isSaving переход обычный, с любым из них — полной загрузкой', async () => {
    fleet.documents = ['optout']
    const silent = await open('/', { noCanReload: true })
    const asking = await open('/')
    const saving = await open('/', { noCanReload: true, isSaving: true })
    fleet.deploy('b')
    await poll(silent, fleet)
    await poll(asking, fleet)
    await poll(saving, fleet)
    await until(() => [silent, asking, saving].every((tab) => tab.count('notify') === 1), 'о сборке не сказали')

    await silent.click('/about')
    await silent.see('about')
    await asking.click('/about')
    await saving.click('/about')
    await loaded(asking, 2)
    await loaded(saving, 2)

    expect(silent.documents).toEqual(['/'])
    expect(await release(silent)).toBe('a')
    expect(await release(asking)).toBe('b')
    expect(await release(saving)).toBe('b')
  })

  test('без useNewVersion переход всё равно идёт полной загрузкой', async () => {
    const tab = await open('/', { silent: true })
    fleet.deploy('b')
    await poll(tab, fleet)

    await tab.click('/about')
    await loaded(tab, 2)

    expect(await release(tab)).toBe('b')
  })
})

/** The probes answer with the new build, but the document was served by a pod with the old one. */
async function stuck(): Promise<Tab> {
  const tab = await open()
  fleet.probes = ['b']
  fleet.latest = 'b'
  await poll(tab, fleet)
  await until(() => tab.count('notify') === 1, 'о новой сборке не сказали')
  return tab
}

describe('перезагрузка попала на старый под', () => {
  test('после «Обновить» про эту сборку молчит и сама не перезагружается; про следующую — говорит', async () => {
    const tab = await stuck()
    await tab.click('update')
    await loaded(tab, 2)

    await poll(tab, fleet)
    await poll(tab, fleet)
    expect(tab.count('notify')).toBe(1)
    expect(await tab.page.getByTestId('update').count()).toBe(0)
    expect(tab.documents).toEqual(['/', '/'])

    fleet.probedAs = 'release-c'
    fleet.latest = 'c'
    await poll(tab, fleet)
    await until(() => tab.count('notify') === 2, 'о следующей сборке не сказали')
  })

  test('переход сразу после перезагрузки обычный: круга нет, а спустя 15 с — снова полной загрузкой', async () => {
    const tab = await stuck()
    await tab.click('/about')
    await loaded(tab, 2)

    /* The new document learns of the same build on return to the tab, seconds after the reload. */
    await tab.show(true)
    await until(() => tab.count('notify') === 2, 'после перезагрузки не проверила')
    await tab.click('home')
    await tab.see('home')
    expect(tab.documents).toEqual(['/', '/about'])

    await tab.pass(120_000)
    expect(tab.documents).toEqual(['/', '/about'])

    await tab.click('/about')
    await loaded(tab, 3)
  })
})

describe('ошибка отрисовки', () => {
  test.each(['render error', 'setup error', 'loader error', 'update error'])(
    'сломалась отрисовка («%s»), новая сборка уже на подах → одна перезагрузка сразу, не дожидаясь опроса',
    async (name) => {
      const tab = await open()
      fleet.deploy('b')

      await tab.click(name)
      await loaded(tab, 2)

      expect(await release(tab)).toBe('b')
      expect(tab.count('asked:error')).toBe(1)
    },
  )

  test('опрос только что видел старые поды, а через 8 с поды сменились и отрисовка сломалась → перезагрузка сразу', async () => {
    const tab = await open()
    await poll(tab, fleet, { probes: false })
    await tab.pass(8000)
    fleet.deploy('b')

    await tab.click('render error')
    await loaded(tab, 2)

    expect(await release(tab)).toBe('b')
  })

  test.each([
    ['упал watch', 'watch error'],
    ['отрисовка показывает отказ запроса', 'failed request'],
    ['сломанный блок уже показала граница ошибок', 'bounded error'],
  ])('%s → только notify, набранное на месте', async (_name, button) => {
    const tab = await open()
    await tab.page.getByTestId('draft').fill('черновик')
    fleet.deploy('b')

    await tab.click(button)
    await until(() => tab.count('notify') === 1, 'о новой сборке не сказали')
    await settle()

    expect(tab.documents).toEqual(['/'])
    expect(await tab.page.getByTestId('draft').inputValue()).toBe('черновик')
  })

  test('из обработчика события, при canReload false и пока идёт запись — только notify', async () => {
    const typing = await open()
    const busy = await open()
    const saving = await open('/', { noCanReload: true, isSaving: true })
    await busy.page.getByTestId('busy').check()
    await saving.page.getByTestId('busy').check()
    fleet.deploy('b')

    await typing.click('handler error')
    await busy.click('render error')
    await saving.click('render error')
    await until(() => [typing, busy, saving].every((tab) => tab.count('notify') === 1), 'о новой сборке не сказали')
    await settle()

    expect([typing, busy, saving].map((tab) => tab.documents)).toEqual([['/'], ['/'], ['/']])
    expect(busy.count('asked:error')).toBe(1)
  })

  test('перезагрузка попала на старый под → второй раз по этой сборке не грузит', async () => {
    const tab = await open()
    fleet.probes = ['b']
    fleet.latest = 'b'
    await tab.click('render error')
    await loaded(tab, 2)

    await tab.pass(20_000)
    await tab.click('render error')
    await until(() => tab.count('notify') === 1, 'о сборке не сказали')
    await settle()

    expect(tab.documents).toEqual(['/', '/'])
  })

  test('страница уже уходит → не мешает', async () => {
    const tab = await open()
    fleet.deploy('b')
    await tab.page.evaluate(() => {
      location.href = '/about?delay=1500'
      ;[...document.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'render error')!.click()
    })

    await until(() => tab.documents.length > 1, 'переход не начался')
    await tab.see('about')

    expect(tab.documents).toEqual(['/', '/about?delay=1500'])
  })
})

describe('ответы API', () => {
  test.each(['api', 'removed api'])(
    'под назвал другую сборку («%s») → сверка сразу, без перезагрузки',
    async (name) => {
      const tab = await open()
      fleet.documents = ['b']
      fleet.latest = 'b'

      await tab.click(name)

      await tab.see('update')
      expect(tab.count('notify')).toBe(1)
      expect(tab.documents).toEqual(['/'])
    },
  )

  test('`latest.json` называет сборку вкладки → чужой верит со второй сверки, не раньше чем через минуту', async () => {
    const tab = await open()
    /* A rollback, or the start of a rollout where all probes hit old pods: one check cannot tell them apart. */
    fleet.documents = ['b']
    /* Half of the polling minute: its first tick will come less than a minute after the first check. */
    await tab.pass(30_000)

    await tab.click('api')
    await until(() => fleet.probeRequests === 4, 'не сверилась')
    /* The first check must finish: while it is running, the polling does not start its own. */
    await settle()
    /* The one-minute tick comes half a minute after the first check. */
    await tab.pass(30_000)
    await until(() => fleet.probeRequests === 8, 'опрос не сверился')
    await settle()
    expect(tab.count('notify')).toBe(0)

    await poll(tab, fleet)

    expect(tab.count('notify')).toBe(1)
  })

  test('ответ не из /api/** сверку не заводит', async () => {
    const tab = await open()
    fleet.documents = ['b']

    await tab.page.evaluate(() => fetch('/some/page').then((response) => response.text()))
    await settle()

    expect(fleet.probeRequests).toBe(0)
  })

  test('whenBuildChecked спрашивает `latest.json` сейчас, а про его другую сборку — поды', async () => {
    const tab = await open()
    /* `latest.json` already names another build, but the pods were rolled back to the previous one: the old code
       is exactly what they need. */
    fleet.latest = 'b'
    await tab.click('check build')
    await until(() => tab.count('status:current') === 1, 'откат принят за новую сборку')
    fleet.deploy('b')

    await tab.click('check build')

    await until(() => tab.count('status:outdated') === 1, 'сборку не сверили')
    await until(() => tab.count('notify') === 1, 'о новой сборке не сказали')
  })

  test('в окне выкатки ответ нового пода ничего не меняет', async () => {
    const tab = await open()
    fleet.documents = ['b']
    fleet.probes = ['a', 'b']

    await tab.click('api')
    await until(() => fleet.probeRequests === 4, 'не сверилась')
    /* The probes must have time to answer: while a check runs, no second one starts even without the pause. */
    await settle()
    await tab.click('removed api')
    await until(() => tab.count('answered') === 2, 'нет ответа')
    await settle()

    /* The second check comes no sooner than 15 s later. */
    expect(fleet.probeRequests).toBe(4)
    expect(tab.count('notify')).toBe(0)
  })
})

async function ask(path: string, method: string) {
  const response = await fetch(fleet.url + path, { method })
  const body = method === 'HEAD' ? '' : await response.text()
  return { status: response.status, type: response.headers.get('content-type') ?? '', body }
}

describe('неизвестный /api/**', () => {
  test.each(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])('%s → 404 JSON с кодом ROUTE_NOT_FOUND', async (method) => {
    const answer = await ask('/api/nope/deeper', method)

    expect(answer.status).toBe(404)
    expect(answer.type).toContain('application/json')
    expect(JSON.parse(answer.body)).toMatchObject({
      statusCode: 404,
      message: 'Такого адреса или метода нет. Если страница открыта давно, обновите её',
      data: { code: 'ROUTE_NOT_FOUND' },
    })
  })

  test.each([
    ['чужой метод живого пути', 'POST', '/api/about', 404],
    ['чужой метод ручки только на POST', 'GET', '/api/save', 404],
    ['HEAD неизвестного', 'HEAD', '/api/nope', 404],
    ['HEAD живой GET-ручки', 'HEAD', '/api/about', 200],
    ['сама ручка', 'POST', '/api/save', 200],
    ['вход не перехвачен', 'GET', '/api/auth/session', 200],
    ['и он же любым методом', 'DELETE', '/api/auth/a/b', 200],
    ['страница приложения вне /api', 'GET', '/nope', 200],
  ])('%s: %s %s → %i', async (_name, method, path, status) => {
    expect((await ask(path, method)).status).toBe(status)
  })
})

/** Hold back the chunk containing this text until the test releases it. */
async function chunkOf(tab: Tab, text: string): Promise<{ requested: Promise<void>; release: () => void }> {
  const requested = Promise.withResolvers<void>()
  const released = Promise.withResolvers<void>()
  await tab.page.route(`${fleet.cdnUrl}/_nuxt/*.js`, async (route) => {
    const response = await route.fetch()
    if ((await response.text()).includes(text)) {
      requested.resolve()
      await released.promise
    }
    await route.fulfill({ response })
  })
  return { requested: requested.promise, release: released.resolve }
}
