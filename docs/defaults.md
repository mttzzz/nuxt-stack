# Заводские настройки, заголовки, линтер и новые гарды

## Заводские настройки

Что проекту не нужно писать в `nuxt.config.ts`: модуль ставит это сам. Своё значение проекта главнее, выключателя нет — он не нужен.

| Настройка                    | Ставится                       | Своё значение проекта                                                         |
| ---------------------------- | ------------------------------ | ----------------------------------------------------------------------------- |
| пресет Nitro                 | `bun`                          | `nitro.preset`, `NITRO_PRESET`, `--preset`, `nitro.config.ts`                 |
| `nitro.imports.autoImport`   | `false`                        | `nitro.imports.autoImport` или `nitro.imports: false`                         |
| `nitro.ignore`               | `modules/**`                   | дописывается к вашему списку                                                  |
| `nitro.builtinModules`       | `bun`                          | дописывается к вашему списку                                                  |
| `nitro.compressPublicAssets` | `{ brotli: true, gzip: true }` | в `nuxt.config.ts`: любое, в том числе `false`; `nitro.config.ts` не читается |
| `icon.clientBundle.scan`     | скан и по `.ts`                | свой `scan` заменяет заводской целиком                                        |

- `autoImport: false` выключает только подстановку имён: `server/utils` в `#imports` остаётся.
- Свой вход сервера (`stack.server`) работает только с пресетом `bun`; другой пресет — ошибка сборки.
- Если статику сжимает шлюз, ставьте `compressPublicAssets: false`: сборка будет быстрее.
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

У всех проектов одни команды: «зелено» у одного значит то же, что у другого. За этим следит гард `checkScripts`.

```jsonc
// package.json, scripts
"fmt": "bun fmt --no-script",
"fmt:check": "bun fmt --no-script --check",
"lint": "bun lint --no-script --type-aware -f unix",
"lint:fix": "bun lint --no-script --fix --fix-suggestions --type-aware --type-check -f unix",
"typecheck": "bun --bun nuxt prepare && bun run typecheck:ts && bun run typecheck:vue",
"typecheck:ts": "bun check --no-script -p .nuxt/tsconfig.server.json && bun check --no-script -p .nuxt/tsconfig.shared.json && bun check --no-script -p .nuxt/tsconfig.node.json",
"typecheck:vue": "vue-typecheck -p .nuxt/tsconfig.app.json --checker bun"
```

- Своё — в конец общей команды, через `&&`: `… && bun run typecheck:packages`.
- `--no-script` обязателен: без него `bun check` запускает скрипт `check` проекта, и проверка зелёная, ничего не проверив.
- `fmt:check`, `lint` и `typecheck` идут в pre-push (`lefthook.yml`) без условий.
- `eslint`, `prettier`, `oxlint`, `oxfmt`, `vue-tsc` не нужны. `@mttzzz/vue-typecheck` у всех одной версии, её называет гард.

```jsonc
// .oxlintrc.json
{
  "extends": ["./node_modules/@mttzzz/nuxt-stack/oxlint.json"],
  "env": { "browser": true, "node": true, "es2025": true },
  "options": { "reportUnusedDisableDirectives": "error" },
  "ignorePatterns": ["node_modules", ".nuxt", ".output", "dist"],
}
```

Плагины, категории и правила — общие. `env`, `ignorePatterns` и `options.reportUnusedDisableDirectives` через `extends` не приезжают: без них
проект молча линтуется слабее, за этим следит гард `lintConfig`.

**Линт видит весь код проекта, и тесты со скриптами тоже.** Общий конфиг снимает в `test/`, `scripts/` и `*.test.ts` только то, что в них норма:
`no-await-in-loop`, `no-console`, `no-empty-pattern`, `no-underscore-dangle`, `no-unsafe-type-assertion`, `unbound-method`, `consistent-function-scoping`. Исключить
можно `node_modules`, `.nuxt`, `.output`, `dist`, `.tmp`, `.lane`, `.data`, `drizzle`, `**/*.md`; остальное — с причиной:
`lintConfig: { ignored: { 'vendor/**': 'копия чужого кода, правят её там' } }`.

`.oxfmtrc.json` наследовать нечем: файл остаётся в проекте, гард `formatConfig` сверяет его с общим. Свои элементы `ignorePatterns` и `overrides`
и новые ключи — можно.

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

| Гард             | Краснеет, когда                                                                                | Данные                          |
| ---------------- | ---------------------------------------------------------------------------------------------- | ------------------------------- |
| `mutationFrames` | ручка `post`/`put`/`patch`/`delete` или плагин без кадра; кадр внутри транзакции               | без настройки молчит            |
| `iconNames`      | имени нет в наборе; иконка из `app/`, `shared/` не едет со сборкой                             | наборы `@iconify-json/*` и свои |
| `emailCase`      | у таблицы с `email` и `emailVerified` почта уникальна с учётом регистра                        | таблицы drizzle в `server/`     |
| `devSignIn`      | ручка `dev-login`, `dev/login`, `dev-sign-in`, `dev-otp` открыта; прод задаёт `NUXT_TEST_MODE` | такие ручки                     |
| `laneReset`      | в `lanes/db-reset.sql` нет эталонных блоков pg-boss                                            | `pg-boss` и `lanes/lane.toml`   |
| `manifestReload` | обработчик `app:manifest:update` сам перезагружает: `reloadNuxtApp`, `location.reload`         | `app/`                          |
| `formatConfig`   | формат разошёлся с общим                                                                       | `.oxfmtrc.json`                 |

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
