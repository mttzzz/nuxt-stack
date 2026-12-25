# Заводские настройки, заголовки, линтер и новые гарды

## Заводские настройки

Что проекту не нужно писать в `nuxt.config.ts`: модуль ставит это сам. Своё значение проекта главнее, выключателя нет — он не нужен.

| Настройка                                   | Ставится                                   | Своё значение проекта                                                         |
| ------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------- |
| пресет Nitro                                | `bun`                                      | `nitro.preset`, `NITRO_PRESET`, `--preset`, `nitro.config.ts`                 |
| `nitro.imports.autoImport`                  | `false`                                    | `nitro.imports.autoImport` или `nitro.imports: false`                         |
| `nitro.ignore`                              | `modules/**`                               | дописывается к вашему списку                                                  |
| `nitro.builtinModules`                      | `bun`                                      | дописывается к вашему списку                                                  |
| `nitro.compressPublicAssets`                | `{ brotli: true, gzip: true }`             | в `nuxt.config.ts`: любое, в том числе `false`; `nitro.config.ts` не читается |
| `icon.clientBundle.scan`                    | скан и по `.ts`                            | свой `scan` заменяет заводской целиком                                        |
| `experimental.layoutChunk`                  | `false`                                    | `experimental.layoutChunk`                                                    |
| `experimental.defaults.nuxtLink.prefetchOn` | `{ interaction: true, visibility: false }` | любое своё `prefetchOn` там же, у одной ссылки — атрибут `prefetch-on`        |
| имена экспорта в чанках браузера            | полные                                     | `vite.build.rolldownOptions.output.minifyInternalExports`                     |

- `layoutChunk: false` касается проекта с одним файлом в `app/layouts`: Nuxt больше не склеивает всё, что импортирует макет, в один файл, и
  страница входа не качает меню. До первого показа ей нужно меньше кода, файлов больше, а всего с фоновой предзагрузкой выходит на 1–10 %
  больше. Свой `manualChunks` или `codeSplitting` настройку молча отключает.
  Меняется и порядок стилей: стили частей макета, стоящих после `<slot />`, идут теперь до стилей страницы. Если они без `scoped` спорят за один
  элемент с равной специфичностью, победитель сменится — сравните вид.
- **Код страницы по ссылке** едет, когда на ссылку навели мышь, дошли до неё клавиатурой или коснулись её, а не когда она показалась на экране:
  меню не качает на первой загрузке все свои страницы, а логотип над формой входа — главную. Ссылок Nuxt UI (`ULink`, `UButton`,
  `UNavigationMenu`) это тоже касается. Вернуть прежнее одной ссылке — `prefetch-on="visibility"`, всем — `prefetchOn: { visibility: true }`.
  Макет, уведомления и общие компоненты браузер, как и раньше, докачивает в простое после загрузки: страниц среди них нет.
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

- `autoImport: false` выключает только подстановку имён: `server/utils` в `#imports` остаётся.
- Свой вход сервера (`stack.server`) работает только с пресетом `bun`; другой пресет — ошибка сборки.
- Если статику сжимает шлюз, ставьте `compressPublicAssets: false`: сборка будет быстрее.
- **Nuxt UI:** подсказка `UTooltip` не шире 256 пикселей и с переносом строк. Заводские классы здесь и ниже лежат в самих темах Nuxt UI: свои из
  `app.config.ts` складываются с ними, в споре главнее свой. Убрать заводской — обратным классом (`pb-0`).
- **Список выбора** (`USelect`, `USelectMenu`, `UInputMenu`) растёт по самому длинному названию, но не шире экрана и 48rem; что не поместилось,
  переносится.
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

| Гард             | Краснеет, когда                                                                                      | Данные                          |
| ---------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------- |
| `mutationFrames` | ручка `post`/`put`/`patch`/`delete` или плагин без кадра; кадр внутри транзакции                     | без настройки молчит            |
| `iconNames`      | имени нет в наборе; иконка из `app/`, `shared/` не едет со сборкой                                   | наборы `@iconify-json/*` и свои |
| `emailCase`      | у таблицы с `email` и `emailVerified` почта уникальна с учётом регистра                              | таблицы drizzle в `server/`     |
| `devSignIn`      | ручка `dev-login`, `dev/login`, `dev-sign-in`, `dev-otp` открыта; прод задаёт `NUXT_TEST_MODE`       | такие ручки                     |
| `authLog`        | у `betterAuth` задан `logger.level`: каждый отказ входа уходит в Sentry ошибкой                      | `betterAuth(` в `server/`       |
| `laneReset`      | в `lanes/db-reset.sql` нет эталонных блоков pg-boss                                                  | `pg-boss` и `lanes/lane.toml`   |
| `manifestReload` | обработчик `app:manifest:update` сам перезагружает: `reloadNuxtApp`, `location.reload`               | `app/`                          |
| `readNotice`     | каркасу без `UDashboardNavbar` не поставили [полоску о сбое чтения](errors.md#полоска-о-сбое-чтения) | `createQueryClient` в `app/`    |
| `playwright`     | Playwright не той версии, что у пакета: от неё зависит Chromium                                      | `package.json`, свои пакеты     |
| `formatConfig`   | формат разошёлся с общим                                                                             | `.oxfmtrc.json`                 |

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
