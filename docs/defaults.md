# Заводские настройки, заголовки, линтер и новые гарды

## Заводские настройки

Что проекту не нужно писать в `nuxt.config.ts`: модуль ставит это сам. Своё значение проекта главнее, выключателя нет — он не нужен.

| Настройка                        | Ставится                       | Своё значение проекта                                                         |
| -------------------------------- | ------------------------------ | ----------------------------------------------------------------------------- |
| пресет Nitro                     | `bun`                          | `nitro.preset`, `NITRO_PRESET`, `--preset`, `nitro.config.ts`                 |
| `nitro.imports.autoImport`       | `false`                        | `nitro.imports.autoImport` или `nitro.imports: false`                         |
| `nitro.ignore`                   | `modules/**`                   | дописывается к вашему списку                                                  |
| `nitro.builtinModules`           | `bun`                          | дописывается к вашему списку                                                  |
| `nitro.compressPublicAssets`     | `{ brotli: true, gzip: true }` | в `nuxt.config.ts`: любое, в том числе `false`; `nitro.config.ts` не читается |
| `icon.clientBundle.scan`         | скан и по `.ts`                | свой `scan` заменяет заводской целиком                                        |
| `experimental.layoutChunk`       | `false`                        | `experimental.layoutChunk`                                                    |
| имена экспорта в чанках браузера | полные                         | `vite.build.rolldownOptions.output.minifyInternalExports`                     |
| имена компонентов и директив     | проверяются с типами           | `typescript.tsConfig.vueCompilerOptions`                                      |

- `layoutChunk: false` касается проекта с одним файлом в `app/layouts`: Nuxt больше не склеивает всё, что импортирует макет, в один файл, и
  страница входа не качает меню. До первого показа ей нужно меньше кода, файлов больше, а всего с фоновой предзагрузкой выходит на 1–10 %
  больше. Свой `manualChunks` или `codeSplitting` настройку молча отключает.
  Меняется и порядок стилей: стили частей макета, стоящих после `<slot />`, идут теперь до стилей страницы. Если они без `scoped` спорят за один
  элемент с равной специфичностью, победитель сменится — сравните вид.
- **Код страниц по видимым ссылкам** Nuxt берёт заранее, и модуль (`stack.deployGuard`) откладывает это на три секунды после первого экрана: меню
  показывается вместе с ним и качало бы код всех своих разделов, пока едут данные самой страницы. Щелчок ничего не ждёт. Каким ссылкам это нужно,
  решает, как и раньше, `prefetchOn` Nuxt.
- **Имена экспорта в чанках** полные. Короткие (`t`, `n`, `r`) при правке одной страницы сдвигаются у всех, кто берёт из того же файла: правка
  трёх страниц приложения переименовала 107 файлов из 134, а с полными — четыре, сами страницы и входной файл. За двенадцать обычных выпусков
  подряд вкладка докачивает на 15 % меньше. Цена — первое открытие: на десяти приложениях до первого показа выходит на 0,5–3 % больше
  (1–18 КБ brotli), странице входа — на 1–4 КБ. Если к вам приходят в основном по одному разу, верните короткие:

  ```ts
  // nuxt.config.ts
  export default defineNuxtConfig({
    vite: { build: { rolldownOptions: { output: { minifyInternalExports: true } } } },
  })
  ```

- **Неизвестный компонент или директива в шаблоне** — ошибка `typecheck:vue` и в редакторе: `checkUnknownComponents`, `checkUnknownDirectives`. На проде Vue рисует `<UButon>` и удалённое окно
  пустым тегом и молчит. Компонент, который регистрирует плагин, объявите в `GlobalComponents`, директиву — в `GlobalDirectives`. Опечатку в
  свойстве и в событии проверка не видит: `checkUnknownProps` ругается и на верный код — на обёртки с `$attrs` и на обобщённый компонент под
  `Lazy…`, `<LazyUCalendar>` и `<LazyUTable>`.
- `autoImport: false` выключает только подстановку имён: `server/utils` в `#imports` остаётся.
- Свой вход сервера (`stack.server`) работает только с пресетом `bun`; другой пресет — ошибка сборки.
- Если статику сжимает шлюз, а чанки не едут с CDN, ставьте `compressPublicAssets: false`: сборка будет быстрее. С CDN не ставьте: в бакет едут
  сжатые копии из сборки.
- **Nuxt UI:** подсказка `UTooltip` не шире 256 пикселей и с переносом строк. Заводские классы здесь и ниже лежат в самих темах Nuxt UI: свои из
  `app.config.ts` складываются с ними, в споре главнее свой. Убрать заводской — обратным классом (`pb-0`).
- **Список выбора** (`USelect`, `USelectMenu`, `UInputMenu`) растёт по самому длинному названию, но не шире экрана и 48rem; что не поместилось,
  переносится.
- **Green, yellow and red of a state** (`success`, `warning`, `error`) are darker on a light page: shades 800, 800 and 700 instead of 500, which could not be read.
  Your own `--ui-warning` and the like, written outside `@layer`, win.
- **Полоса прокрутки** тонкая, цвета приглушённого текста, у всего, что прокручивается. Правило стоит в слое `base`: спрячет её утилита
  `[scrollbar-width:none]`.
- **Телефон:** каркас, окна и уведомления Nuxt UI не уходят под клавиатуру и вырез, [подробно](interface.md#телефон-и-планшет).
- **Колесо мыши** не меняет число в поле с фокусом, `UInputNumber` и `<input type="number">`: листается страница.
- **Home, End, PageUp и PageDown в `UInputNumber`** двигают каретку, а не ставят `min`, `max` и ±10.
- **Точка в `UInputNumber`** годится вместо запятой. В поле для целых дробную часть отбивают обе, а следующие цифры оно дописывает: из `2.5` выйдет 25. Если дробное там возможно, разрешите его в `format-options`.
- Задали свой `icon.clientBundle.scan` — `.ts` в `globInclude` добавляйте сами. Без `@nuxt/icon` настройка не действует и ставить его не заставляет.

## Защитные заголовки

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  stack: {
    // по умолчанию ["'self'"]; встраиваемое в чужую страницу называет её адрес, не встраиваемое никуда — ["'none'"]
    headers: { frameAncestors: ["'self'", 'https://client.example.com'] },
  },
})
```

| Заголовок                   | Значение                                                                  |
| --------------------------- | ------------------------------------------------------------------------- |
| `X-Content-Type-Options`    | `nosniff`                                                                 |
| `Referrer-Policy`           | `strict-origin-when-cross-origin`                                         |
| `Strict-Transport-Security` | `max-age=63072000`, без `includeSubDomains` и `preload`; в `nuxt dev` нет |
| `Content-Security-Policy`   | `frame-ancestors …` по списку                                             |
| `X-Frame-Options`           | `SAMEORIGIN` или `DENY`, пока в списке только `'self'` или `'none'`       |
| `Accept-CH`                 | `Sec-CH-UA-Platform-Version`, только на HTML; `Critical-CH` нет           |
| `X-Powered-By: Nuxt`        | убирается                                                                 |

- **Приложение во фрейме (Mini App, виджет) без своего `frameAncestors` покажет пустое окно.**
- Ставится только то, чего в готовом ответе нет: `routeRules`, ручка, middleware и плагин проекта главнее.
- Своя `Content-Security-Policy` с `frame-ancestors` остаётся как есть. Без него пакет добавляет вторую политику с одним
  `frame-ancestors`: браузер исполняет обе.
- Свой `X-Frame-Options` — `frame-ancestors` не добавится: браузер предпочёл бы его вашему.
- Ошибки в JSON Nuxt отдаёт строже (`no-referrer`, `frame-ancestors 'none'`, `DENY`), это остаётся.
- Работает и с `stack.server: false`: это плагин Nitro. Свой вход получает заголовки, если отвечает через `useNitroApp().fetch`.
- Файлы, которые отдаёт CDN или бакет, этих заголовков не получают.
- HSTS браузер читает только по https. Тестовый стенд с https запомнит его на своё имя.
- `stack: { headers: false }` — без заголовков.

## Поисковики — `stack.search`

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  stack: { search: false },
})
```

| Значение     | Кому подходит                  | Что делает                                                               |
| ------------ | ------------------------------ | ------------------------------------------------------------------------ |
| `false`      | порталу за входом              | `X-Robots-Tag: noindex, nofollow` на каждом ответе и `robots.txt` пакета |
| `['/about']` | порталу с открытой страницей   | то же, кроме названных страниц: точный путь, без вложенных               |
| `true`       | сайту, который должны находить | ничего: `robots.txt` и карта сайта — ваши                                |

- **Ответить обязан проект.** Умолчания нет: молчаливый запрет убрал бы из поиска витрину, а заметили бы это через недели. Без ответа пакет ничего не
  закрывает, а гард `search` краснеет.
- **`Disallow: /` запрета не заменяет, а отменяет его.** Закрытую в `robots.txt` страницу поисковик не откроет, `noindex` не увидит и покажет её адрес из
  чужой ссылки. Поэтому `robots.txt` пакета поисковикам вход открывает, а остальным сборщикам закрывает. Свой `public/robots.txt` с закрытым поиском —
  ошибка сборки: удалите его.
- Свой `X-Robots-Tag` ручки или `routeRules` главнее. Метатеги `robots` больше не нужны.
- Файлы, которые отдаёт CDN или бакет, заголовка не получают: там нужен свой `robots.txt` в корне. Не кладите его, если файлы по ссылке забирает
  сервис, который его слушается.

## Линт, формат и типы

Команды, общий конфиг линтера и формата — в [checks.md](checks.md).

## Гарды: что добавилось

```ts
stackGuards({
  mutationFrames: {
    call: ['emitUpsert', 'emitDelete', 'publish*'],
    wrappers: ['createReorderEndpoint'],
    except: { 'server/api/profile/avatar.post.ts': 'аватар видит только сам человек' },
  },
})
```

| Гард              | Краснеет, когда                                                                                                        | Данные                          |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `mutationFrames`  | ручка `post`/`put`/`patch`/`delete` или плагин без кадра; кадр внутри транзакции                                       | без настройки молчит            |
| `iconNames`       | имени нет в наборе; иконка из `app/`, `shared/` не едет со сборкой                                                     | наборы `@iconify-json/*` и свои |
| `emailCase`       | у таблицы с `email` и `emailVerified` почта уникальна с учётом регистра                                                | таблицы drizzle в `server/`     |
| `devSignIn`       | ручка `dev-login`, `dev/login`, `dev-sign-in`, `dev-otp` открыта; прод задаёт `NUXT_TEST_MODE`                         | такие ручки                     |
| `authLog`         | у `betterAuth` задан `logger.level`: каждый отказ входа уходит в Sentry ошибкой                                        | `betterAuth(` в `server/`       |
| `laneReset`       | в `lanes/db-reset.sql` нет эталонных блоков pg-boss                                                                    | `pg-boss` и `lanes/lane.toml`   |
| `lockedCommits`   | a commit changed by hand in `bun.lock`: the archive stays the former one, and Bun installs the old code without a word | `bun.lock`                      |
| `manifestReload`  | обработчик `app:manifest:update` сам перезагружает: `reloadNuxtApp`, `location.reload`                                 | `app/`                          |
| `readNotice`      | каркасу без `UDashboardNavbar` не поставили [полоску о сбое чтения](errors.md#полоска-о-сбое-чтения)                   | `createQueryClient` в `app/`    |
| `search`          | проект не сказал, [виден ли он поисковикам](#поисковики--stacksearch)                                                  | `stack.search`                  |
| `playwright`      | Playwright не той версии, что у пакета: от неё зависит Chromium                                                        | `package.json`, свои пакеты     |
| `formatConfig`    | формат разошёлся с общим                                                                                               | `.oxfmtrc.json`                 |
| `browserTooltips` | `title` on an HTML tag, `UButton`, `UIcon` and the like shows the browser's own tooltip: `UTooltip` instead            | templates in `app/`             |
| `controlNames`    | у кнопки из значка, ссылки из картинки, поля или окна нет имени; на телефоне имя спрятано с подписью                   | шаблоны в `app/`                |
| `keyboardClicks`  | `@click` на `div`, `UBadge`, `UIcon`: с клавиатуры не нажать                                                           | шаблоны в `app/`                |
| `formWords`       | `UForm` со схемой без `novalidate`, а поле внутри проверяет браузер                                                    | шаблоны в `app/`                |
| `rejectedFiles`   | у `UFileUpload` с `accept` нет `@reject`: брошенный чужой файл пропадает молча                                         | шаблоны в `app/`                |
| `errorPage`       | нет `app/error.vue`, или она показывает английский текст самой ошибки                                                  | `app/error.vue`                 |
| `pageWeight`      | вместе со страницей едет график или календарь, таблица и редактор закрытого окна                                       | страницы, макеты                |
| `apiRoutes`       | адрес `/api/…` в коде браузера не ведёт ни к одной ручке, или у неё другой метод                                       | `app/`, `shared/`, `server/api` |
| `idleRoutes`      | nobody calls an `/api` endpoint: neither the tab, nor the server, nor a script or a setting                            | `server/api`, all the code      |
| `fetchDeadline`   | у запроса с сервера нет `signal`; у любого `$fetch` стоит `timeout`: зависшее тело он не обрывает                      | `app/`, `shared/`, `server/`    |
| `migrations`      | схема drizzle изменилась без миграции; ветки миграций не сведены                                                       | `drizzle.config.ts`             |

- `mutationFrames` смотрит саму ручку, модуль за её реэкспортом и фабрику в `export default make(…)`; кадр из службы глубже — это `except`
  с причиной или имя службы в `call`.
- `iconNames` видит только имена строкой (`i-lucide-x`, `lucide:x`): собранные из переменной не проверяются.
- **`laneReset`: блоки из `src/test/guards/lane-reset.sql` дописывают к своим, а не вместо них.** Замените файл эталоном — пропадут ваши
  блоки: строки, по которым задачи ставят снова, и адреса с ключами внешних систем, приехавшие копией прода. Эталонные копируйте как есть:
  сверка идёт без комментариев, пробелов и регистра вне строк.
- `laneContract` ищет токены ботов Telegram (`NUXT_TELEGRAM_…TOKEN`) в `.env.test`, ключах `runtimeConfig` и коде `server/`: каждый
  гасится пустой строкой в `[env]` дорожки или назван в `laneContract.telegram` с причиной.
- `devSignIn` узнаёт отказ по `if` с `!import.meta.dev`, `!…testMode`, `!(import.meta.dev || …testMode)` или `NODE_ENV === 'production'`,
  за вызовами идёт на два шага.
- `emailCase` считает только уникальность одной колонки по всей таблице: ``.on(sql`lower(${t.email})`)`` или `.on(lower(t.email))`, без
  `.where(…)` и соседних колонок. Уникальность среди неудалённых — это `skip` с причиной.
- Перезагрузка в `onClick` уведомления — можно: перезагружает человек.

### Подключить, не исправляя всё сразу

Гарды по местам — `browserTooltips`, `controlNames`, `keyboardClicks`, `formWords`, `rejectedFiles`, `pageWeight`, `apiRoutes`, `idleRoutes`, `fetchDeadline` — берут число
известных мест:

```ts
stackGuards({
  controlNames: { known: 40 },
  fetchDeadline: { except: { 'server/modules/files/relay.ts': 'срок задаёт хранилище' } },
})
```

- `known` — сколько таких мест сегодня; число назовёт сам гард. Стало больше — тест красный и перечисляет все, меньше — просит снизить число.
- `except`: files where it is meant to be so, with the reason. A key that ends with `/` is a whole directory. They are not counted, and the guard asks to
  remove an exception that is no longer needed.
- `controlNames`: имя — `aria-label` или слова внутри, полю — подпись `UFormField` или `label`. Подсказка `UTooltip` именем не становится, и
  на телефоне её нет.
- `pageWeight` называет место правки, а не страницу: `<LazyUCalendar>` в одном поле даты снимает вес со всех, кто его зовёт. График под `Lazy…`
  сдвигает то, что ниже, — дайте блоку постоянную высоту. Do not start its code early "together with the data": it competes with the
  data. A home page with charts on a slow phone, numbers seen: 2.53 s with the charts in the page, 2.00 s with `Lazy…`, 2.20 s with an early start.
- `apiRoutes` не видит ручек, заведённых модулем или в `nuxt.config.ts`, и адресов, собранных не с `/api/`.
- `idleRoutes` looks for addresses in `app`, `shared`, `layers`, `server`, `services`, `packages`, `scripts` and the settings of delivery. Tests do not count:
  they outlive the page too. A client that hides `/api` in its base address (`openapi-fetch`) is invisible, so name its directory in `except`.
  **Before you delete an endpoint, look for its callers in two places:** the gateway log, and the neighbours. A neighbour in the cluster calls it by the name
  of the service, past the gateway, and the log knows nothing of it.
- `fetchDeadline`: на сервере `signal: AbortSignal.timeout(10_000)`, в браузере — `timeoutSignal(10_000)` из `/errors`.
  **`timeout` у `$fetch` — не срок:** ofetch 1.5 снимает его, как только пришли заголовки, и зависшее тело ждёт дальше, а рядом с `signal` не ставит
  вовсе. Сигнал — свой на каждый запрос, не в `$fetch.create`: там вышедший срок оборвал бы и все следующие. С `retry` он один на все попытки.
  Файлу, который течёт через сервер, срок оборвал бы долгую загрузку: ему — `signal: event.req.signal`, запрос закроется вместе с вкладкой.
  Настройки из переменной (`fetch(url, init)`) гард пропускает.
- `migrations` сверяет схему со снимком последней миграции, без базы. Миграцию заводит `bun run db:generate`, её SQL можно править;
  `--custom` — только для данных: снимок она берёт с прошлой миграции. Писали миграции руками, и снимков нет — заведите один:

  ```sh
  rm -f drizzle/*/snapshot.json                 # читает их только drizzle-kit
  bun run db:generate --name baseline           # снимок всей схемы
  psql "$EMPTY_DATABASE_URL" -f drizzle/*_baseline/migration.sql
  diff <(pg_dump -sOx "$PROD_COPY_URL") <(pg_dump -sOx "$EMPTY_DATABASE_URL")
  echo '-- снимок схемы, таблицы уже есть' > drizzle/*_baseline/migration.sql
  ```

  Do not skip the two lines in the middle: a baseline over a schema that has drifted from the real tables hides the difference for good. Names of constraints
  may differ; a column or an index that differs needs a migration of its own.
