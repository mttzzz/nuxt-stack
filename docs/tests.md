# Тестовый набор

## Юниты без сети — `/test/unit`

Прелоад `bun test`: наружу юниты не ходят, а настоящая база — только файлу, который её попросил.

```ts
// test/setup/unit-preload.ts
import { unitPreload } from '@mttzzz/nuxt-stack/test/unit'

unitPreload()
```

```ts
// test/unit/orders-db.test.ts
import { allowDatabase } from '@mttzzz/nuxt-stack/test/unit'

const url = allowDatabase() // адрес из POSTGRES_URL окружения
```

`bun test ./test/unit --preload ./test/setup/unit-preload.ts`. Прелоад читает `.env.test` запасными значениями, ставит `BUN_UNIT_TEST=1`,
подменяет `POSTGRES_URL` адресом, по которому никто не отвечает, и пускает `fetch`, `WebSocket`, `Bun.connect`, `Bun.SQL`, `node:net`,
`node:tls` и `node:http` только на loopback. Клиент по умолчанию `Bun.sql` и `new Bun.SQL()` без адреса ведут в никуда.

- Отказ называет адрес, тест и файл и роняет тест, даже если код проглотил ошибку. Свой `fetch` тест подменяет как раньше.
- Прелоад — в скрипте юнитов, а не в `[test]` у `bunfig.toml`: оттуда он запретил бы сеть и интеграционным тестам.
- `allowDatabase()` — разрешение на один файл. Нет `POSTGRES_URL` — ошибка, а не пропуск; база не `…_dev`, `…_test` или `…_w<N>` — тоже. Не
  оборачивайте вызов в `try` и `skipIf`: файл без базы прошёл бы зелёным.
- База за пулером, а тест ходит под ролью, которую завёл сам: `allowDatabase({ direct: 'postgres.example.com:5432' })` открывает этому файлу и
  прямой адрес той же базы. Функция по-прежнему отдаёт адрес из `POSTGRES_URL`, хост в нём замените сами.
- Это база окружения (в дорожке — dev-база): тест, который меняет схему или чистит таблицы, заводит рядом свою `…_w<N>`.
- Не перехватываются клиенты Bun на своём коде (`Bun.fetch`, `Bun.redis`, `Bun.S3Client`), DNS, дочерние процессы и воркеры.

## Компонентные тесты — `/test/component`

Прелоад `bun test`: happy-dom и `.vue`, собранные как в Nuxt — авто-импорты и компоненты проекта берутся из `.nuxt`. Нужны свои
`unimport`, `@happy-dom/global-registrator` и `nuxt prepare` до тестов.

```ts
// test/setup/component-preload.ts
import { beforeEach } from 'bun:test'

import { componentPreload } from '@mttzzz/nuxt-stack/test/component'

await componentPreload()

const { cleanup } = await import('@testing-library/vue')
const { createPinia, setActivePinia } = await import('pinia')

beforeEach(() => {
  cleanup()
  document.body.innerHTML = ''
  setActivePinia(createPinia())
})
```

```ts
import { mockNuxtRuntime } from '@mttzzz/nuxt-stack/test/component'

mockNuxtRuntime({ useRoute: () => ({ query: {} }), useToast: () => ({ add: () => {} }) })
```

- **`vue`, `pinia`, testing-library в прелоаде — только `await import()` после вызова.** Статический `import` загрузил бы Vue раньше DOM.
- `$fetch` из `mockNuxtRuntime` и из файла `stubs` становится и `globalThis.$fetch`, как в приложении: им ходят `/tables` и `/operations/client`.
- Рантайм Nuxt (`useRoute`, `$fetch`, `useState`, `useToast` Nuxt UI …) падает с подсказкой, пока его не подменили `mockNuxtRuntime`.
  `definePageMeta` и `useSeoMeta` ничего не делают, `defineNuxtPlugin` и `defineNuxtRouteMiddleware` отдают переданное. Свои заглушки с
  состоянием — файлом: `componentPreload({ stubs: 'test/setup/stubs.ts' })`, каждый его экспорт главнее авто-импорта.
- **Заглушка на `globalThis` не действует там, где имя подставлено импортом.** `Object.assign(globalThis, { reloadNuxtApp })` переносите в
  `mockNuxtRuntime`, имя библиотеки (VueUse) — в `mock.module` самой библиотеки.
- Таймеры Nuxt (`setInterval`, `requestIdleCallback`, `cancelIdleCallback`) остаются функциями браузера: поддельные таймеры теста
  подменяют их как обычно. Адрес страницы — `http://localhost/`, свой задаёт `happyDOM.setURL`.
- Обычные `.ts` под `app/` получают библиотеки, заглушки и только `shared/utils`, чтобы тест не тянул клиент входа. Ещё каталоги —
  `tsDirs: ['shared/utils', 'app/utils']`. `.vue` видит всё, что видит в сборке.
- Компоненты проекта подключаются сами; компоненты из `node_modules` (`UButton`) тест даёт сам — `global.components` или `global.stubs`.
  Зарегистрированный тестом компонент главнее и своего. `import { UIcon } from '#components'` работает так же.
- Дочерние компоненты проекта импортируются статически, как в сборке: тест грузит всю цепочку, даже заменённую в `global.stubs`. Если в ней
  модуль библиотеки с `#imports` или `#build` (`@nuxt/ui/components/prose`), замените его `mock.module` до импорта страницы.
- Добавили композабл или компонент, а тест его не видит — `nuxt prepare` ещё не было.

## Стенд

Сервер прод-сборки и его база, на которых идут интеграционные и браузерные тесты. Описание — `test/stack.ts`, оно в
[README](../README.md#тестовый-стенд); поднимает стенд сам прогон.

```ts
// test/setup/integration-preload.ts
import { beforeAll } from 'bun:test'

import { truncateAll } from '../helpers/db'
import stack from '../stack'

await stack.assertReady()

beforeAll(truncateAll)
```

- **На верхнем уровне прелоада, а не в `beforeAll`:** у хука свой срок, и сборка в него не помещается. В `globalSetup` Playwright — первой
  строкой. До `assertReady()` базы может ещё не быть: её создаёт стенд.
- Стенда нет — прогон поднимает его и пишет об этом строку в stderr. Гаснет он через 12 секунд после последнего прогона, чем бы тот ни кончился:
  Ctrl+C и `kill -9` ничего после себя не оставляют. Два прогона разом делят одну сборку и один сервер.
- Исходники изменились после сборки — новый прогон поднимает стенд заново, а если на прежней сборке ещё идёт другой, ждёт его конца. Решается это
  один раз, в начале: правка посреди прогона его не касается. `--watch` и `--ui` — один прогон, пока открыты: за новой сборкой перезапустите их.
- Сборка, миграции или сервер упали — `assertReady()` отказывает с кодом и концом журнала. Весь журнал — `.tmp/test-stack/server.log`.
- Postgres и Redis дорожки прогон спрашивает до сборки и ждёт 15 секунд. Соседей из `readiness` ждёт до трёх минут: служба бывает готова только
  после подъёма стенда. Кого нет, называет сразу, строкой в stderr, и ещё раз — в ошибке, если не дождался.
- Стенд получает окружение, с которым запустили прогон, а не то, что переписал прелоад. Ключи из `envWhitelist` ищите в нём.
- С `bun test --parallel=2` и больше строка о подъёме появится, только когда кончится первый файл: вывод воркеров Bun придерживает.
- Нужен Linux: свои процессы стенд узнаёт по `/proc`.

Руками, `bun run test:server`, — когда стенд нужен и между прогонами: отлаживаете тест, смотрите страницы в браузере. Прогоны берут его как есть
и не гасят. Изменились исходники — прогон откажет: остановите стенд (Ctrl+C или `bun run test:down`), и следующий поднимет новый сам. Соседей
такой стенд не ждёт: чего нет, прогон называет сразу. `test:down` гасит стенд чекаута, кто бы его ни поднял.

## E2E внутри стенда — `/test/e2e`

`test` Playwright, в котором браузер не ходит наружу. Тест падает на чужой запрос (он оборван), чужой сокет, непойманную ошибку страницы и
`console.error`.

```ts
import { standTest } from '@mttzzz/nuxt-stack/test/e2e'
// test/e2e/fixtures.ts
import { test as base } from '@playwright/test' // или '@nuxt/test-utils/playwright'

import stack from '../stack'

export const test = standTest(base, { stack, allow: ['api.example.com', 'centrifugo'] })
```

```ts
test('обрыв показывает ошибку', async ({ page, expectedErrors }) => {
  expectedErrors.push('не удалось загрузить') // строка или RegExp, только этот тест
})
```

- Запускать `bun --bun playwright test`: под Node исходники пакета не загрузятся.
- Со `stack` стенд проверяется до первого теста и без `globalSetup`. Сосед так и не поднялся — падает один тест с его именем, и прогон
  останавливается с кодом 130, а не ждёт срока каждого теста. `globalSetup` со своим `assertReady()` нужен, когда до тестов вы готовите базу.
- Своё — loopback, `baseURL`, хранилище стенда, `allow` и имена, которые `--host-resolver-rules` проекта направил на loopback. Ваши
  `launchOptions.args` складываются с запретом разрешать чужие имена.
- Чужой ответ, нужный тесту, подменяйте `page.route` или `page.routeWebSocket` — они главнее. В своём `route` на всё зовите `fallback()`, а не
  `continue()`: `continue` отправит и чужой запрос.
- Отказ своего сервера тест не роняет: о 4xx, 5xx и неоткрывшемся сокете (401 на upgrade отозванной сессии) браузер пишет в консоль сам.
  Прочие его сообщения (CSP, тип модуля) и те же слова из `console.error` страницы — роняют.
- Браузер по `connectOptions` и `launchPersistentContext` не охраняются.
- Better Auth отдаёт с одного адреса три кода в минуту, и четвёртый тест входа получает 429. Дайте каждому свой адрес клиента — фикстурой
  `extraHTTPHeaders: async ({}, use) => use({ 'x-forwarded-for': свойАдрес() })`.

`criticalPathBudget` — сколько байт по сети браузер качает до старта приложения: entry, `modulepreload`, блокирующие скрипты и стили.
Playwright ему не нужен.

```ts
import { criticalPathBudget } from '@mttzzz/nuxt-stack/test/e2e'

await criticalPathBudget({ host: stack.host, path: '/auth/signin', budgets: { js: 250_000, css: 30_000 } })
```

- Байты — как отдал сервер: entry обязан прийти в `br` (`compressPublicAssets`), файл в двух местах считается один раз.
- Чужой блокирующий ресурс — ошибка; намеренный называют в `allow: ['https://telegram.org']`, и в сумму он не входит.
