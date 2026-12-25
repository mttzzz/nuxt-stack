# @mttzzz/nuxt-stack

Общий стек проектов на Nuxt 4, Nitro 3 и Bun: ошибки в Sentry, вкладки, которые переживают выкатку, сервер и его выключение, права и
сессия, вход по коду, ошибки запросов, списки и таблицы, живое соединение, повтор записи без дублей, задачи pg-boss, миграции, хранилище S3,
почта, Telegram, тестовый стенд и гарды.

Пакет — для SPA (`ssr: false`), которое работает в Kubernetes на Bun, ходит в Postgres через PgBouncer в режиме `transaction` и
выкатывается Helm-чартом. Каждая часть появилась из настоящего сбоя; причина записана рядом с кодом.

## Установка

```sh
bun add github:mttzzz/nuxt-stack#v3.10.0
```

Пакет — исходники на TypeScript, без сборки: их компилирует сам проект. Нужны Bun ≥ 1.5, Nuxt ≥ 4.7.1 и `nitro` 3 в `dependencies`.

Обязательные соседи: `@sentry/bun`, `@sentry/core`, `@sentry/vite-plugin`, `srvx` и `@sentry/vue`, если Sentry ловит и ошибки браузера.
Остальные — только для того, что вы подключаете:

| Подпуть                         | Нужны ещё                                   |
| ------------------------------- | ------------------------------------------- |
| `/jobs`, `/jobs/migrate`        | `pg-boss`, `zod`                            |
| `/migrate`, `/postgres`         | `postgres`, `drizzle-orm`                   |
| `/redis`                        | `ioredis`                                   |
| `/mail`                         | `nodemailer`                                |
| `/better-auth`                  | `better-auth`, `drizzle-orm`                |
| `/sign-in/form`                 | `@nuxt/ui`                                  |
| `/forms/dispute`                | `@nuxt/ui`                                  |
| `/tables/data-table`            | `@nuxt/ui`                                  |
| `/tables/filter-bar`            | `@nuxt/ui`, `@internationalized/date`       |
| `/tables/sortable-header`       | `@nuxt/ui`                                  |
| `/test/stack`                   | `postgres`                                  |
| `stack.server.websocket`        | `crossws`                                   |
| `/live`                         | `crossws`                                   |
| `/live/redis`                   | `crossws`, `ioredis`                        |
| `/lists`                        | `drizzle-orm`, `zod`                        |
| `/sessions`, `/operations`      | `drizzle-orm`                               |
| `/checks`, `/flows`, `/uploads` | `drizzle-orm`                               |
| `/query`                        | `@tanstack/vue-query`                       |
| `/query/notice`                 | `@tanstack/vue-query`, `@nuxt/ui`           |
| `/test/component`               | `unimport`, `@happy-dom/global-registrator` |
| `/test/e2e`                     | `@playwright/test`, кроме бюджета           |
| `/test/inspect`                 | `@playwright/test`, `axe-core` (контраст)   |

## Настройка

```ts
export default defineNuxtConfig({
  modules: ['@mttzzz/nuxt-stack'],
  stack: {
    sentry: { dsn: 'https://key@o1.ingest.sentry.io/1', org: 'my-org', project: 'my-app' },
  },
})
```

`stack.sentry` обязателен: настройки или явное `false`. Права в браузере (`stack.access`) включают сами, остальное работает сразу:

| Настройка              | Что включено                                                                            | Выключить |
| ---------------------- | --------------------------------------------------------------------------------------- | --------- |
| `stack.deployGuard`    | вкладка переживает выкатку                                                              | `false`   |
| `stack.server`         | свой вход Bun                                                                           | `false`   |
| `stack.requiredEnv`    | [без чего сервер не стартует](docs/boot-check.md): по умолчанию не проверяется          | —         |
| `stack.headers`        | [защитные заголовки](docs/defaults.md); приложению во фрейме нужен `frameAncestors`     | `false`   |
| `stack.search`         | [виден ли сайт поисковикам](docs/defaults.md#поисковики--stacksearch): ответ обязателен | `true`    |
| `stack.version`        | [опрос новой сборки](docs/version.md)                                                   | `false`   |
| `stack.unknownApi`     | [404 на неизвестный `/api/**`](docs/version.md)                                         | `false`   |
| `stack.mobile`         | [каркас и окна Nuxt UI над клавиатурой телефона](docs/interface.md#телефон-и-планшет)   | `false`   |
| `stack.keepFetchRetry` | [`$fetch` без повторов](docs/errors.md)                                                 | `true`    |

Заводские значения `nuxt.config.ts` (пресет `bun`, автоимпорт сервера, сжатие, иконки) — в [docs/defaults.md](docs/defaults.md); заданное
проектом главнее. Все поля описаны в `src/sentry/types.ts`, `src/deploy-guard/types.ts`, `src/server/types.ts`
и `src/access/types.ts`.

## Сайт без JavaScript

Пакет годится и странице, которую рисует сервер: свой вход Bun, выключение, заголовки, Sentry на сервере, 404 на неизвестный `/api/**`. Частям,
которые работают во вкладке, там делать нечего:

```ts
export default defineNuxtConfig({
  modules: ['@mttzzz/nuxt-stack'],
  features: { noScripts: true, inlineStyles: true },
  stack: {
    sentry: { dsn: '…', org: 'my-org', project: 'my-site', client: false },
    deployGuard: false,
    version: false,
  },
})
```

С `client: false` нет ни скрипта Sentry в `<head>`, ни `/api/sentry-tunnel`, и `@sentry/vue` не нужен.

## Части с отдельным описанием

| Подпуть                                          | Что в нём                                                                                                     |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `/errors`, `/errors/server`, `/query`            | [разбор сбоя запроса, отказы сервера, клиент vue-query, полоска о сбое чтения](docs/errors.md)                |
| `/forms`, `/forms/dispute`                       | [форма правки, которая не возвращает старое, и чужой вариант под полем](docs/forms.md)                        |
| `/version`                                       | [новая версия во вкладке](docs/version.md)                                                                    |
| `/sign-in`, `/sign-in/form`, `/mail/code-letter` | [вход по коду: страница, письмо, предел писем](docs/sign-in.md)                                               |
| `stack.openPages`, `/test/open-pages`            | [вход и страницы по ссылке приходят готовым HTML](docs/open-pages.md)                                         |
| `/better-auth`                                   | [ручки Better Auth, открытые снаружи](docs/sign-in.md#что-отвечает-снаружи--portal)                           |
| `/people`, `/test/people`                        | [кто из людей кого может менять: правило и его тесты](docs/people.md)                                         |
| `/test/access`                                   | [таблица прав: каждая роль на каждой ручке, своя запись и чужая](docs/access.md)                              |
| `/sessions`                                      | [список устройств, отзыв, конец сессий](docs/sessions.md)                                                     |
| `/lists`                                         | [бесконечные списки, фильтры и селекты на сервере](docs/lists.md)                                             |
| `/tables`, `/tables/data-table`                  | [таблица списка, панель фильтров; строки, адрес и фильтры порознь](docs/tables.md)                            |
| `/money`, `/money/byn.css`                       | [сумма в белорусских рублях и её знак](docs/money.md)                                                         |
| `/live`, `/live/redis`                           | [живое соединение, мост между подами](docs/live.md)                                                           |
| `/operations`                                    | [повтор записи без дублей](docs/operations.md)                                                                |
| `/checks`                                        | [ночная сверка: каких строк в базе быть не должно](docs/data-checks.md)                                       |
| `/flows`                                         | [пульс обменов с чужими службами](docs/flows.md)                                                              |
| `/uploads`, `/uploads/client`, `/uploads/rules`  | [файлы людей прямо в хранилище](docs/uploads.md)                                                              |
| `/telegram`                                      | [отправка в Telegram](docs/telegram.md)                                                                       |
| `/test/unit`, `/test/component`, `/test/e2e`     | [прелоады и фикстуры тестов, вес первого экрана](docs/tests.md)                                               |
| `/test/bad-service`                              | [клиент против службы, которая молчит, рвёт ответ и шлёт не то](docs/tests.md#плохая-служба--testbad-service) |
| `/test/inspect`, `nuxt-stack inspect`            | [робот осматривает страницы: в конце каждого e2e и обходом портала](docs/inspect.md)                          |
| `oxlint.json`, `oxlint.program.json`             | [линт, формат и типы у всех проектов](docs/checks.md)                                                         |
| —                                                | [интерфейс: чем из Nuxt UI заменить своё](docs/interface.md)                                                  |

## Sentry

Только ошибки: ни трассировки, ни replay, ни Crons. В dev и на `localhost` SDK не работает, логгеры пишут в консоль.

- Сервер: SDK поднимается раньше кода приложения. 5xx обработчиков уходят с исходной ошибкой, намеренные 4xx (`createError`) — нет.
  Необработанная ошибка внешнего API со статусом 4xx — это поломка, и она уходит. Свой фильтр — `errorReportFilter`. В юните
  его проверяет `reachesSentry(error, errorReportFilter)` из `/test/sentry` — вместе с правилами самого пакета.
- Браузер: события идут через `/api/sentry-tunnel`, пользователя и IP вписывает сервер — из сессии, которую читает `/access`, а без него из
  `event.context.user`. Намеренный 4xx из `createError` и отказы API о сессии сами не уходят, только через логгер; 403 от API и 503 шлюза —
  события. Страницы, чьё окружение не починить, — `client.disabledRoutes`. Шум браузера и фреймворка глушит встроенный список, сетевые
  сбои — `ignoreNetworkErrors`.
- SDK браузера — отдельный файл. Страница берёт его после первого экрана: когда вкладка освободится, но не позже двух секунд после старта, а при
  первой ошибке — сразу. Ошибки, строки консоли и вызовы логгера, случившиеся раньше, уходят через него со своим временем, стеком и метками.
  Закрыли страницу до этого или файл не дошёл — уходят без него, но без аргументов и крошек. Кликов, запросов и переходов первых секунд в
  крошках нет: их записывает сам SDK.
- `@sentry/vue` и `@sentry/core` в коде страниц не импортируйте: SDK вернётся в первый файл, а это 30 КБ сжатого кода до первого кадра. Об
  ошибке сообщает логгер.
- Приложение, которое не поднялось, сообщает о себе само — скриптом из `<head>`, без SDK.
- В проде запись в журнале — одна строка, перевод строки в ней — `\n`: поля и стек находятся по тексту сообщения. Так пишут и логгер, и любая
  `console.*`, в том числе чужая. В dev — как печатает консоль.
- Секреты вырезаны из событий и из журнала прода, кто бы их ни писал: токен бота Telegram (`bot<число>:…`), строка запуска Mini App
  (`tgWebAppData`), подпись `initData` и Telegram Login, query запросов наружу в ошибках `fetch` и `$fetch`, ключи в любом адресе, пароль в адресе
  (`postgresql://user:пароль@…`), значения полей `token`, `password`, `secret`, `authorization`, `cookie`, `apiKey`, `otp` и составных
  (`accessToken`), строка базы в отказе Postgres (`Failing row contains (…)`, `Key (email)=(…)`). Фрагмент адреса браузер не отправляет вовсе.
- Секрет под другим именем не узнать: не пишите его в журнал.

```ts
import { createLogger } from '@mttzzz/nuxt-stack/logger' // в браузере — '@mttzzz/nuxt-stack/logger/client'

const logger = createLogger('orders')
logger.info('заказ принят', { id }) // строка и крошка для следующих событий
logger.error('заказ не сохранён', error) // строка и issue
```

`createLogThrottle(мс)` оттуда же пропускает одинаковую запись раз в окно и считает проглоченные.

`defineSentryTask` (`/sentry/task`) — задача Nitro, чей сбой становится issue: сам планировщик о нём молчит.

| Переменная                    | Что делает                                                                                  |
| ----------------------------- | ------------------------------------------------------------------------------------------- |
| `SENTRY_RELEASE`              | имя релиза; при сборке                                                                      |
| `SENTRY_AUTH_TOKEN`           | загрузка карт исходников; при сборке, без неё карт нет                                      |
| `SENTRY_DEFERRED_UPLOAD_FILE` | карты грузит отдельный процесс, сборка его не ждёт; рядом появятся `.log`, `.pid` и `.exit` |
| `SENTRY_DISABLED`             | `1` — серверный Sentry выключен, туннель отвечает 204; `0` — включён где угодно             |

**Серверный Sentry работает только в поде Kubernetes** и не там, где [идут тесты](docs/boot-check.md): прод-сборка, запущенная ради проверки, слала бы свои
падения в прод-проект. О том, что он выключен, говорит строка в журнале. Сервер живёт не в кластере — задайте `SENTRY_DISABLED=0`, но не ради проверки:
события пойдут в настоящий проект.

## Вкладка переживает выкатку

Чанк пропал после выкатки или не дошёл с CDN:

- до старта приложения — один автоповтор, при нём ассеты идут со своего адреса, а не с CDN; не помогло — экран с кнопкой;
- в работающем приложении — вкладка перезагружается, только если чанка действительно больше нет, и не чаще трёх раз за пять минут;
- щёлкнули, а код страницы не доехал — вкладка открывает её целиком. Сети нет или сервер не отвечает — вкладка и всё набранное остаются на месте,
  а на Nuxt UI всплывает «Страница не открылась» с кнопкой «Повторить». Без Nuxt UI скажите сами: событие окна `app:page-unreachable`, повтор —
  `event.detail.retry()`;
- не доехал код страницы, который браузер брал заранее, — вкладка и всё набранное в ней целы, а страницу новой сборки откроет щелчок;
- браузер без import maps (iOS ниже 16.4) видит объяснение вместо пустой страницы;
- приложение не поднялось за 45 секунд — отчёт в Sentry; ожидание сессии (`waitForSession`) в этот срок не входит.

Пока приложение не смонтировано, вместо пустой страницы — экран загрузки: сразу фон, через 0,6 с точки, через 8 с текст «Загрузка идёт дольше
обычного» со ссылкой на обновление. Виден он, как только пришёл CSS приложения. Свой экран главнее: `app/spa-loading-template.html` в проекте
или в слое либо `spaLoadingTemplate` в `nuxt.config.ts`; `spaLoadingTemplate: false` оставит страницу пустой. При строгом `style-src` в CSP
экрану нужен `'unsafe-inline'` или свой шаблон: без стилей текст о долгой загрузке виден сразу.

В свой шаблон добавьте `<canvas aria-hidden="true" style="position:absolute;top:0;left:0;pointer-events:none"></canvas>`: без него Safari не
покажет экран, пока не загрузятся все веб-шрифты из CSS или само приложение. Без `position:absolute` холст занял бы 300×150 и сдвинул экран.
Стили шаблона ставьте раньше разметки.

Чанков прошлых сборок в новом образе нет. С CDN (`app.cdnURL`) вкладка берёт их оттуда, а если до CDN не дотянулась — у сервера, и за прежним
чанком на CDN идёт он. Без CDN их отдаёт сам сервер из бакета, куда выкатка публикует чанки: `stack.deployGuard.oldChunksFrom: 'https://my-app.fra1.digitaloceanspaces.com'`. Адрес публичный, ключи хранилища поду не нужны; на
тестовом стенде его меняет `NUXT_DEPLOY_GUARD_OLD_CHUNKS_FROM`. Маршруты, правила кеша и `immutable` для `/_nuxt/` и `/_fonts/` пакет ставит
сам.

Поду со своей `networkPolicy` откройте порт 443 адреса, по которому бакет отвечает изнутри сети DigitalOcean: он частный, и правило «наружу»,
из которого исключены частные сети, туда не пускает. Узнать его можно из пода: `Bun.dns.lookup('my-app.fra1.digitaloceanspaces.com')`.

Сервер ставит `Cache-Control` ответам, у которых его нет, и `x-app-build-id` — всем. Цвета и шрифт экранов — `stack.deployGuard.theme`.

## Сервер

```ts
// server/plugins/graceful-shutdown.ts
import { defineGracefulShutdown } from '@mttzzz/nuxt-stack/server/shutdown'

export const { plugin, budgetMs } = defineGracefulShutdown({
  requestsTimeoutMs: 20_000,
  drain: [{ name: 'задачи', close: jobs.stop, timeoutMs: 30_000 }],
  close: [
    { name: 'соединения шины', close: jobs.close, timeoutMs: 5_000 },
    { name: 'Redis', close: closeRedisClients, timeoutMs: 2_000 },
    { name: 'Postgres', close: closeDbPool, timeoutMs: 5_000 },
  ],
})
export default plugin
```

По SIGTERM проба готовности сразу отвечает 503, запросы и задачи доигрывают, затем по порядку закрываются клиенты и пулы. Шина закрывается
в две фазы, `stop` и `close`: пока запросы и задачи доигрывают, они ставят новые задачи (см. «Задачи»). `budgetMs` — худший случай; он обязан
поместиться в `terminationGracePeriodSeconds`, и это сверяет гард. Без плагина процесс дождётся только запросов. Хуки `close` Nitro в проде не
зовутся: закрытие пула должно быть шагом.

Работу после ответа (`event.waitUntil`) выключение ждёт вместе с запросами. Middleware проекта пишите на `defineMiddleware` из `nitro`: на
`nuxt/server` он подменяет запрос, и `waitUntil` в ручке за ним бросает.

```ts
// server/api/health/ready.get.ts
import { defineReadiness } from '@mttzzz/nuxt-stack/server/readiness'

export default defineReadiness({ db: () => db.execute(sql`select 1`), jobs: jobs.startupBarrier })
```

Готовность — разовый барьер старта. Моргание общей базы не должно выкидывать из балансировки все поды сразу.

Веб-сокеты включает `stack.server.websocket: { path, maxFrameBytes, backpressureLimitBytes }`. Файл `server/server.ts` и свой `nitro.entry`
с пакетом несовместимы: сборка скажет об этом.

Тело запроса больше 128 МБ сервер отклоняет словами. Ручке, которая читает его потоком, предел задаёт `stack.server.bodyLimitsMb: { '/api/uploads': 500 }`.

## Права и сессия

Способность — синхронная функция от пользователя и текст отказа. Сессию читает обёртка ручки, а не хук `request`: ошибку хука Nitro глотает и
пускает запрос дальше без пользователя.

| Подпуть          | Что в нём                                                                                                                   |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `/access`        | способности и права; общее для сервера и браузера                                                                           |
| `/access/server` | чтение сессии и обёртки ручек                                                                                               |
| `/access/client` | `can`, вход с возвратом, ожидание сессии и наблюдение за ней                                                                |
| `stack.access`   | `<Can>`, `<Cannot>`, гейт страниц и запрос сессии вместе с HTML; `true` или `{ deniedRedirect, publicPages, earlySession }` |
| `/test/access`   | вход для юнита ручки, обход API гостем и [таблица прав](docs/access.md)                                                     |

```ts
// shared/utils/abilities/users.ts — имя экспорта и есть ключ
import { anyPermission, defineAbility, permission } from '@mttzzz/nuxt-stack/access'

export const viewUsers = permission('viewUsers') // право: его выдают ролям
export const viewPeople = anyPermission('viewUsers', 'editUsers') // любое из; само правом не является
export const editPartner = defineAbility(
  (user, partnerId: string) => user.partnerIds.includes(partnerId),
  'Вы не админ этого партнёра',
)

// shared/utils/abilities.ts — единственный список модулей
import * as users from './abilities/users'

export const abilities = { users }

// shared/types/access.d.ts — отсюда типы ключей, страниц и event.context.user
import type { abilities } from '../utils/abilities'
import type { SessionUser } from './session'

declare module '@mttzzz/nuxt-stack/access' {
  interface Register {
    user: SessionUser
    abilities: typeof abilities
  }
}
```

`permissionCatalog(abilities)` — права с доменами для матрицы ролей и проверки ключей из базы; право, чей ключ не совпал с именем экспорта, —
ошибка. Домены идут в порядке списка, а права внутри домена — по алфавиту: порядка экспортов в файле JavaScript не сохраняет. Нужен свой —
отсортируйте, например, по списку подписей. `allows(ability, user, …args)` — проверка без события.

Роли и базу типизирует `PermissionKey` — только права. **А в типе пользователя `permissions` — это `AbilityKey[]`**: права выводятся из
способностей, способности — из пользователя, и с `PermissionKey[]` типы замкнулись бы в круг.

### Сервер

```ts
// server/plugins/session.ts
import { defineSessionPlugin } from '@mttzzz/nuxt-stack/access/server'

export default defineSessionPlugin({
  read: (headers) => auth.api.getSession({ headers, returnHeaders: true }),
  isBanned: (user) => user.banned === true,
})

// server/api/partners/[id].patch.ts
import { authorize, defineProtectedEventHandler } from '@mttzzz/nuxt-stack/access/server'

export default defineProtectedEventHandler(viewUsers, async (event) => {
  const partner = await findPartner(getRouterParam(event, 'id', { decode: true }))
  authorize(event, editPartner, partner.id) // второй шаг: право зависит от загруженного
  return updatePartner(partner, await readBody(event), event.context.user)
})
```

| Кто пришёл                                 | Ответ                     | `data.code`           |
| ------------------------------------------ | ------------------------- | --------------------- |
| вошёл, права нет                           | 403 с текстом способности | `FORBIDDEN`           |
| гость; сессия истекла; пользователь удалён | 401                       | `UNAUTHORIZED`        |
| заблокирован                               | 403                       | `ACCOUNT_BANNED`      |
| сессию не прочитать                        | 503 и `Retry-After`       | `SESSION_UNAVAILABLE` |
| прислал нулевой байт, и он дошёл до базы   | 400                       | `BAD_REQUEST`         |

- `defineAuthenticatedEventHandler` пускает любого, кто вошёл: доступ решает сам ресурс. Для своей обёртки есть `protect(event, ability)` и
  `authenticate(event)`, для сокета — `readSession(headers)`: его `unavailable` — не «вы не вошли», закрывают кодом 1013.
- Своей обёртке поверх `protect` нужен и `refuseUnstorable(event, handler)`: без него нулевой байт в запросе — 500, а не 400.
- **Ручка без обёртки не проверяет ни вход, ни блокировку.** Готовому `event.context.user` обёртки не верят.
- Тело запроса в памяти не копится и читается один раз: второе чтение — ошибка.
- `isBanned` смотрит на то, что вернул `read`: с `cookieCache` Better Auth блокировка вступала бы в силу с опозданием.
- Пользователя в `customSession` читают с `.catch(rethrowSessionReadFailure)` из `/better-auth`: иначе сбой базы уходит из
  `/api/auth/get-session` пустым 500.
- Не прочитали сессию — одна строка в минуту с числом пропущенных: warn, если дело в базе, и error, если в коде. Свой журнал —
  `onReadFailure`.

### Браузер

```ts
// app/plugins/session.client.ts
import { provideAccess, watchSession } from '@mttzzz/nuxt-stack/access/client'

export default defineNuxtPlugin({
  name: 'session',
  setup() {
    provideAccess({ session: useSession(), abilities })
    watchSession({
      unavailable: (kind) => notifyUnavailable(kind), // 503 на действие человека; о чтениях говорит сам экран
      ended: () => {
        if (!isSigningOut()) endSession() // был вошедшим, а сессии больше нет; свой выход проект отличает сам
      },
    })
  },
})

// app/middleware/01.auth.global.ts
import { signInRedirect } from '@mttzzz/nuxt-stack/access/client'

export default defineNuxtRouteMiddleware(async (to) => {
  const target = await signInRedirect(to)
  if (target !== undefined) return navigateTo(...target)
})

// app/pages/invite/[code].vue
definePageMeta({ access: 'public' })
```

```ts
// app/pages/auth/signin.vue
import { useSignInReturn } from '@mttzzz/nuxt-stack/access/client'

const busy = ref(false)
const openTarget = useSignInReturn({ route: useRoute(), navigate: navigateTo, busy })

async function submit() {
  busy.value = true
  /* Обрыв сети — исключение, а не `error`: без catch форма осталась бы занятой навсегда. */
  const { error } = await signIn.emailOtp({ email, otp }).catch((cause: unknown) => ({ error: cause }))
  if (error) busy.value = false
  else await openTarget() // после ответа, а не из onSuccess
}
```

```vue
<script setup lang="ts">
definePageMeta({ ability: 'viewUsers' }) // с аргументами из адреса — { name: 'editPartner', params: ['id'] }
</script>

<template>
  <Can :ability="editUsers"><UserForm /></Can>
  <UButton v-if="can(editPartner, partner.id)" />
</template>
```

- Права в браузере — удобство, а не защита: данные закрывает сервер.
- `can` принимает и имя способности: меню хранит ключи строками. Способность, которая упала, — «нельзя» и issue; на сервере — 500.
- Гейт страниц стоит после middleware проекта. Нет права — страница ошибки 403, а с `deniedRedirect` — переход туда; закрыта и она — страница
  ошибки. На сервере гейта нет: сессию знает только браузер.
- `waitForSession({ required: true })` не принимает сбой чтения и молчание сервера за «не вошёл»: после отказа перечитывает раз в 5 секунд, без
  ответа — через 30 секунд и дальше вдвое реже, а через две минуты показывает экран 503. Всё это время виден экран загрузки, и отчёта о том, что приложение не поднялось, нет.
- **Запрос «кто вошёл» уходит вместе с HTML,** не дожидаясь кода страницы, и его ответ достаётся первому чтению клиента Better Auth: данные
  приходят раньше на один поход к серверу. В проекте для этого ничего писать не нужно. Уходит он там, где страница сессию ждёт: на закрытых и
  на странице входа, которая уводит вошедшего; на страницах с `access: 'public'` его нет. Не удался — приложение спросит само, как без него.
  Ручки Better Auth не на `/api/auth` или клиент шлёт свои заголовки — ранний ответ никто не возьмёт, выключите:
  `access: { earlySession: false }`.
- Страница входа — `/auth/signin`. Гость попадает на неё с `?redirect=`, и после входа — туда, куда шёл, в том числе когда вошёл в соседней
  вкладке. Чужой адрес и сама страница входа в `?redirect=` — это главная. С подписанным запросом OAuth (`?sig=…`) страницу входа не
  покидают: дальше ведёт ответ Better Auth. Проверенный адрес отдельно — `returnPath(route.query.redirect)`.
- Без входа открыты только страница входа и страницы с `definePageMeta({ access: 'public' })` — всё остальное, и адрес, которого нет, закрыто.
  Своим условиям (конец сессии, макет) признак виден в `route.meta.access`. Открытая страница сессии не ждёт; нужен ей ответ — пусть
  дождётся сама: `waitForSession({ required: false })`. `signInRedirect(to, { required })` главнее `access`.
- Страницу, которую добавил модуль и где `definePageMeta` поставить негде, открывает настройка:
  `access: { publicPages: ['/docs'] }` (это и `/docs/:pathMatch(.*)*`). Адрес без страницы — ошибка сборки.
- `access: 'public'` вместе с `ability` — ошибка 500 на этой странице.
- Возврат на `/api/…`: вкладка идёт на главную, а когда та показана, адрес открывает сам браузер — ответ-файл вкладку не меняет, и иначе
  она осталась бы на странице входа, а обновление качало бы файл снова. Ответ-страница или JSON всё равно окажется на экране.
- `openTarget()` зовите после ответа на вход, а не из `onSuccess`: Better Auth просит стор перечитать сессию только после него, и переход
  изнутри вернул бы человека на страницу входа.
- `ended` приходит, когда вошедший перестал им быть, откуда бы вкладка об этом ни узнала: 401 нашего API, выход в соседней вкладке, возврат
  после сна, удалённый пользователь. **Выход в этой вкладке — тоже потеря**, его отличает флаг проекта. Гостю `ended` не приходит, а сбой
  чтения сессии — не потеря.
- `watchSession` видит `fetch` и `$fetch`. Для XMLHttpRequest и своих повторов есть `sessionProblem(status, body)` и
  `unavailableKind(status, body)`: чей это 503 — приложения, которое не прочитало сессию, или шлюза. `body` — разобранный JSON ответа.

### Тесты

```ts
import { guestAccess, withSession } from '@mttzzz/nuxt-stack/test/access'

await handler(withSession(event, { user })) // или 'guest', 'banned', 'unavailable'

await guestAccess({
  host: stack.host,
  open: { 'GET /api/health/ready': [200, 'проба'], '* /api/internal/**': [404, 'внутренний слушатель'] },
})
```

`guestAccess` зовёт гостем каждый маршрут сборки под `/api/**` и требует 401 `UNAUTHORIZED`. Маршруты он берёт из
`.output/server-routes.json`, который пишет `stack.access`. Всё открытое перечисляют в `open`: статус и причина; лишняя запись — тоже ошибка.
Запись `/api/files/**` открывает всё под префиксом, а если в сборке есть сама ловушка `[...key].ts` — только её.

`accessTable` делает то же каждой ролью, со своей записью и с чужой, а что запрос изменил, спрашивает у базы — [docs/access.md](docs/access.md).

## Postgres, Redis, сеть, почта, Better Auth

```ts
import { createBetterAuthLogHandler, portal } from '@mttzzz/nuxt-stack/better-auth'
import { createMailer, gatewayTransport } from '@mttzzz/nuxt-stack/mail'
import { retryOnFreshConnection } from '@mttzzz/nuxt-stack/net'
import { createPostgresClient, devSingleton } from '@mttzzz/nuxt-stack/postgres'
import { createRedisClient } from '@mttzzz/nuxt-stack/redis'
```

- `createPostgresClient` готов к PgBouncer: без подготовленных запросов и со сроком каждого запроса. Там же разбор ошибок:
  `isUniqueViolation`, `isForeignKeyViolation`, `isDatabaseQueryFailure`, `isTransientPgError`, `rootCauseMessage`. `createTransientGate`
  говорит, молчать ли об обрыве: первую минуту — да, плановое переключение пулера или мастера проходит само.
- `createRedisClient(role, options)` пишет обрыв одной строкой и поднимает тревогу, если связи нет минуту. Узел, который замолчал, не
  закрыв соединение, замечает за 5 секунд; через 8 команда отвечает отказом, даже если молчат и новые соединения. Командам, которые ждут
  дольше (`BLPOP`, `XREAD BLOCK`), задайте свои `socketTimeout` и `commandTimeout`. `closeRedisClients` закрывает всех.
- `retryOnFreshConnection` повторяет запрос ровно раз, когда сервер закрыл keep-alive соединение, не ответив. Получил ли он запрос, при этом
  не видно, поэтому запрос обязан переживать повтор.
- `createMailer(() => gatewayTransport(…))` или `smtpTransport(…)`: настройки читает первая отправка.
- `portal({ open })` — плагин Better Auth: снаружи отвечают только вход и названные ручки, а адрес клиента берётся из той части
  `X-Forwarded-For`, которую пишет шлюз, а не клиент ([docs/sign-in.md](docs/sign-in.md#что-отвечает-снаружи--portal)).

## Задачи

```ts
import { ASSETS_ROTATION, createJobs, defineQueues, defineSchedules, SCHEDULE_TICK } from '@mttzzz/nuxt-stack/jobs'

const queues = defineQueues({
  'emails.send': {
    expireInSeconds: 60,
    retentionSeconds: 86_400,
    deleteAfterSeconds: 86_400,
    retryLimit: 3,
    retryDelay: 2,
    retryBackoff: true,
  },
  'reports.daily': { ...SCHEDULE_TICK, expireInSeconds: 600 },
  'assets.mark': ASSETS_ROTATION,
  'assets.gc': ASSETS_ROTATION,
})

export const jobs = createJobs({
  name: 'my-app',
  queues,
  schedules: defineSchedules(
    {
      'reports.daily': { cron: '0 3 * * *', missed: 'once' }, // UTC
      'assets.mark': { cron: '15 4 * * 1', missed: 'once' },
      'assets.gc': { cron: '40 4 * * *', missed: 'once' },
    },
    queues,
  ),
})

// server/plugins/jobs.ts
export default jobs.plugin(() => {
  void jobs.work('emails.send', emailSchema, sendEmail)
  void jobs.workSchedules({ 'reports.daily': report, 'assets.mark': assets.mark, 'assets.gc': assets.sweep })
})
```

Задачи берёт прод; dev — с `NUXT_WORKERS=1`, сервер тестов — никогда. Расписания ведёт только релиз с `NUXT_JOBS_SCHEDULE=1`. **Имя шины не
меняют:** строки прежнего имени останутся в базе, и каждый тик пойдёт дважды.

Второе развёртывание того же образа, которое задачи только отправляет, передаёт в `createJobs` ещё `consumes: () => false`: потребителей,
надзора и расписаний в нём нет, настройки очередей оно не меняет, и готовность его шину не ждёт.

**О каждой проваленной задаче — одно событие**, в пределах 15 секунд. Копии проваленных задач собирает служебная очередь `<имя шины>.lost`, а
пакет её читает и сообщает по записанному итогу: попытки исчерпаны, тело не по схеме или «задача потеряна» — обработчик не уложился в
`expireInSeconds`, под убит, остановка не дождалась. Тик, чей под ушёл, событием не считается: следующий придёт по расписанию.
Обработчик, который сообщает о последней неудаче сам (`lastAttemptLevel: 'info'`), должен молчать, если сработал `job.signal`: об этой
задаче скажет пакет. Issue в Sentry у каждой очереди свой: сбой одной не прячет сбой другой.

Итог выполненной задачи переживает перезапуск пулера: пока соединений нет, запись повторяется до минуты. Не записался и тогда — задача пойдёт
второй раз, поэтому обработчик обязан быть идемпотентен.

Сеть до пулера умирает и молча: ответа на таком соединении ядро ждёт около 16 минут. Поэтому у запроса шины срок 60 секунд, а у
обслуживания таблиц — 10 минут: не ответивший в срок рвёт все её соединения, и следующий открывает новые.

**Выключение — в две фазы.** `jobs.stop` закрывает приём: потребители, надзор и расписания нового не берут, начатые задачи доигрывают.
Отправка работает дальше, потому что задачи ставят и эти обработчики, и запросы, которых ждёт выключение, — даже если шину в процессе ещё не
поднимали. `jobs.close` дожидается начатых отправок, новым отказывает и закрывает соединения. Обе фазы укладываются в отведённое и на мёртвой
сети; задачи, чей итог не успел записаться, снимет надзор. Скрипту хватит одного `jobs.close`: без `stop` он сначала делает и его.

`heartbeatSeconds` — срок отметки «жив», которую обновляет воркер: задачу убитого пода снимут по нему, а не в конце `expireInSeconds`. В
`SCHEDULE_TICK` и `ASSETS_ROTATION` это 180 с: обрыв сети до двух минут живой тик переживает, и второй рядом с ним не начинается. Очереди
с бюджетом в три минуты и меньше нужен `heartbeatSeconds: undefined`, а своё число не ставьте меньше полутора минут.

## Миграции

```ts
// scripts/migrate-prod.ts — собирается `bun build --target=bun` в один файл и идёт отдельным Job до обновления подов
import { pgBossSchema } from '@mttzzz/nuxt-stack/jobs/migrate'
import { migrate } from '@mttzzz/nuxt-stack/migrate'

await migrate({ steps: [pgBossSchema({ name: 'my-app' })] })
```

Под одним локом: миграции drizzle, затем шаги. Схему pg-boss шаг ставит с нуля или обновляет до версии установленного пакета. База с более
новой схемой — образ откатили — не трогается.

**Мажор схемы pg-boss поднимают в две выкатки:** сперва версия, которая умеет работать на более новой схеме, потом та, что её меняет. Иначе
откат образа не поднимется.

## Хранилище

```ts
import { createStorage } from '@mttzzz/nuxt-stack/storage'
import { createAssetRotation } from '@mttzzz/nuxt-stack/storage/assets'

export const storage = createStorage(() => useRuntimeConfig(), { acl: 'public-read' })
export const assets = createAssetRotation(storage) // publish, mark, sweep
```

Адрес и ключи — `NUXT_DO_SPACES_{BUCKET,URL,KEY,SECRET}`, для S3 с адресацией путём — ещё `NUXT_DO_SPACES_FORCE_PATH_STYLE=true`. Файлы
пользователей грузит браузер по `presignUpload`: размер, тип и ACL закреплены подписью, а под тела не принимает. Адрес, который браузер
присылает потом, сверяйте с каталогом записи: `storage.keyUnder('avatars/7', url)`. `keyOf` отвечает лишь «файл из нашего бакета».

Чанки прошлых сборок остаются в бакете: вкладка со старым HTML находит там свои файлы. Живым чанк делает заливка при выкатке и
еженедельная `mark`, а `sweep` удаляет то, чего 30 дней никто не трогал.

Чанк уезжает в бакет сжатым: вместо файла — его копия `.br` из сборки, под тем же именем и типом, с `Content-Encoding: br`. CDN отдаёт её как
есть, а не сжимает на лету слабее. Несжатой копии нет: страницам Nuxt нужны import maps, а каждый браузер с ними принимает brotli по https.
Файлы без `.br` — картинки, шрифты, всё мельче 1 КБ и сборка с `compressPublicAssets: false` — едут как были. Своему скрипту, который берёт
чанк из бакета или с CDN, нужен клиент, понимающий `br` (`fetch` умеет, `curl` — с `--compressed`).

## Тестовый стенд

```ts
// test/stack.ts
import { defineTestStack } from '@mttzzz/nuxt-stack/test/stack'

export default defineTestStack({ port: 3401, dbBase: 'my_app_test', migrate: ['bun', 'scripts/migrate-prod.ts'] })
```

```ts
// прелоад `bun test`; у Playwright то же — в `globalSetup`
import stack from '../stack'

await stack.assertReady()
```

Стенд поднимает сам прогон: собирает прод-сборку, накатывает миграции, запускает сервер и ждёт, пока тот ответит. Живёт стенд, пока идёт хоть
один прогон, и ещё 12 секунд, поэтому два прогона разом и `bun test a && bun test b` обходятся одним. Исходники изменились — следующий прогон
соберёт заново, миграции — накатит. Сборка, мигратор и сервер видят только `.env.test`: настоящих секретов в них нет. Журнал —
`.tmp/test-stack/server.log`.

```json
{ "test:server": "nuxt-stack test:server", "test:down": "nuxt-stack test:down" }
```

`test:server` держит стенд и между прогонами, пока вы его не погасите: Ctrl+C или `test:down`. Подробно — [docs/tests.md](docs/tests.md#стенд).

## Гарды

```ts
// test/unit/infra/stack-guards.test.ts
import { stackGuards } from '@mttzzz/nuxt-stack/test/guards'

import { budgetMs } from '../../../server/plugins/graceful-shutdown.ts'

stackGuards({
  serverModules: {
    allowed: { orders: ['partners'], partners: [] },
    above: { 'server/utils/auth.ts': 'вход собирают из модуля и почты' },
  },
  shutdownBudget: { budgetMs },
  laneBuckets: { prod: 'my-app', dev: 'my-app-dev' },
  imgproxy: { skip: 'картинки не обрабатываем' },
})
```

Гард — тест, который читает файлы проекта и краснеет там, где поломка иначе видна только в проде: разные версии Bun в образах, срок
выключения больше грейса пода, вторая копия Vue, фильтр drizzle, который молча пропускает условие. Полный список — `STANDARD_GUARDS` в
`src/test/guards/index.ts`; каждый можно позвать и отдельно. Выключают гард только причиной: `{ skip: '…' }`. Нашёл десятки мест —
[чинить все сразу не нужно](docs/defaults.md#подключить-не-исправляя-всё-сразу).

`serverModules` держит слои сервера: платформа (`shared/` и `server/` вне модулей), над ней модули, над ними — те, кто их собирает. Импорт, и
типовой тоже, ведёт только вниз: иначе модули замыкаются в цикл через `server/utils`. Маршруты, плагины, middleware и задачи Nitro стоят над
модулями по месту. Любой другой файл, который берёт модуль, называют в `above`, и снизу его больше никто не импортирует. С
`routeShape.glue` это не пересекается: там маршруты, у которых своя логика.

Гард `publicPages` держит список открытых страниц с причинами, как `guestAccess` у ручек:

```ts
stackGuards({
  publicPages: {
    'app/pages/auth/signin.vue': 'вход',
    'app/pages/invite/[code].vue': 'приглашение открывает тот, у кого ещё нет учётной записи',
    '/docs': 'описание API для чужих разработчиков',
  },
})
```

Ключ — файл страницы или адрес из `stack.access.publicPages`. Краснеет на открытой странице без причины, на лишней записи и на `access:
'public'` вместе с `ability`. Страницы, открытые своим `required`, гард не видит.

`bun test --changed` таких тестов не видит, потому что они читают файлы, а не импортируют их. В pre-push они идут отдельной командой; за этим
следит гард `prePush`.

## Команды

| Команда                                            | Что делает                                                                                              |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `nuxt-stack check [--full]`                        | [все проверки проекта разом](docs/checks.md) и итог, которому можно верить                              |
| `nuxt-stack prepare`                               | `nuxt prepare`, но только когда `.nuxt` от него изменится                                               |
| `nuxt-stack test:server`, `test:down`              | держать тестовый стенд между прогонами; погасить любой                                                  |
| `nuxt-stack inspect`                               | [осмотреть каждую страницу портала на стенде](docs/inspect.md#обход-портала--nuxt-stack-inspect)        |
| `nuxt-stack publish-assets`                        | залить чанки сборки в бакет; рабочий каталог — `.output`                                                |
| `nuxt-stack split-output <.output> <куда> [слоёв]` | разложить сборку по слоям образа                                                                        |
| `nuxt-stack data-checks [server/checks.ts]`        | задать [вопросы к данным](docs/data-checks.md) базе из `POSTGRES_URL`; только чтение                    |
| `nuxt-stack compare <адрес сайта>`                 | [даст ли сборка посетителю другое](docs/release.md), чем боевой сайт: код 0 — то же самое               |
| `nuxt-stack check:live <адрес сайта>`              | [жив ли сайт после выкатки](docs/release.md#жив-ли-сайт--checklive): без входа, писем и записей         |
| `nuxt-stack deps-freshness`                        | какие версии вне `package.json` отстали: Bun, шаблон выкатки, imgproxy и свои из `scripts/deps-pins.ts` |

## Разработка

```sh
bun install
bun run fmt:check && bun run lint && bun run typecheck && bun run test
```

Тестам нужны настоящие Postgres, Redis, S3, полный Chromium и WebKit — как их поставить, видно в `.github/workflows/ci.yml`.

Выпуск: поднять `version` в `package.json`, записать изменения в `CHANGELOG.md`, дождаться зелёного CI на `main` и поставить тег `vX.Y.Z`. Мажор —
если проекту нужно что-то менять у себя. Проекты закрепляют тег и обновляются каждый своим коммитом.
