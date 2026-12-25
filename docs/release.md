# Выкатка: что изменится и жив ли сайт

Две команды без входа и без записей: `compare` — до выкатки, `check:live` — после. Обе зовут из корня проекта, обе кладут итог в файл для
робота.

```sh
SENTRY_AUTH_TOKEN=none SENTRY_DEFERRED_UPLOAD_FILE=.tmp/maps.json bun run build
nuxt-stack compare https://my-app.example.com                  # .output против боевого сайта
nuxt-stack check:live https://my-app.example.com --build 1f2e3d4 --closed /api/orders --unknown-email refuse
```

## Даст ли сборка посетителю другое — `compare`

Сверяет то, что доходит до браузера гостя: код ответа, заголовки, текст страниц и файлы. Страницы — главная, вход, неизвестный адрес, всё из
`sitemap.xml` и строк `Allow` в `robots.txt`, former addresses with a `redirect` in the `routeRules` of the project (`/old/**` is asked as `/old/check`); файлы — всё из `.output/public` и то, на что ссылается боевой сайт. Свои пути дописывают в конец:
`nuxt-stack compare https://my-app.example.com /price /docs`.

The command does not build: only the deployment knows what a build has to be. The first line above prepares it, with the same `nuxt build` the
image runs. The Sentry token is needed for the marks that are part of the browser files' names; a fake one will do, the source maps are simply
not uploaded. Add the variables your deployment passes to its own build. No build, sources edited after it, or a build made by the test stand
(no marks, values from `.env.test`) — code `3` and that very line in the answer: an earlier build would match the site and pass for the new one.

| Код | `verdict` | Что значит                                                                         |
| --- | --------- | ---------------------------------------------------------------------------------- |
| `0` | `same`    | посетитель получит то же самое                                                     |
| `1` | `changed` | получит другое: что именно, словами и с адресами                                   |
| `2` | `unknown` | сверить не вышло: сайт молчит, идёт выкатка, сборка не поднялась или сделана иначе |
| `3` | `unbuilt` | сверять нечего: сборки нынешних исходников нет                                     |

Отличием не считаются номер сборки, выпуск, версия пакета, время сборки, адрес CDN и заголовки, которые ставят шлюз, сжатие и часы.

`.tmp/compare/result.json`:

```ts
interface CompareResult {
  verdict: 'same' | 'changed' | 'unknown' | 'unbuilt'
  problem?: string // почему сверить не вышло
  live?: { address: string; build?: string; release?: string; stack?: string }
  next?: { address: string; build?: string; release?: string; stack?: string }
  versions?: string[] // версии пакета после боевой и до этой включительно
  changes: { kind: string; text: string; paths: string[] }[]
  pages: number
  files: number
}
```

`kind` — `status`, `header`, `page`, `styles` (те же стили в другом порядке), `file-new`, `file-gone`, `file-changed` и `file-overwritten`: под
прежним именем другое содержимое. Последнее хуже нового имени — браузер хранит такой файл год, и у вернувшегося человека старый ляжет поверх
новых.

- Сервер из `.output` поднимается сам, в окружении стенда (`test/stack.ts`), а без него — в окружении команды. Настоящих ключей ему не нужно.
  Свои `NUXT_PUBLIC_*`, которые выкатка задаёт поду, передайте команде: они стоят в странице.
- Код страниц за входом сверен: он в файлах браузера. А что меняется только на сервере — ответы ручек, письма, задачи, — команда не видит.
  Поэтому `0` — ответ про посетителя, а не разрешение не читать `CHANGELOG.md`.
- `--with` — сверить с другим: `https://stage.example.com` (файлы тогда находятся только по ссылкам) или каталог готовой сборки. Старше ли тот
  исходников, команда не смотрит.

## Жив ли сайт — `check:live`

Строка на проверку. Чего ждать, команда берёт из `nuxt.config.ts` и `package.json` проекта.

| Проверка               | Что должно быть                                                                                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| готовность             | `/api/health/ready` отвечает `ready`; нет такой пробы — `/api/health` отвечает 200                                                                                 |
| главная                | 200                                                                                                                                                                |
| входной файл, чанк     | приходят сжатыми и с кешем на год, оттуда же, откуда их берёт браузер                                                                                              |
| неизвестный чанк       | 404 без кеша                                                                                                                                                       |
| закрытая ручка         | `--closed /api/orders` отвечает гостю 401                                                                                                                          |
| закрытое у Better Auth | чужие сессии и список людей — 404                                                                                                                                  |
| форма входа            | ручка кода пускает со своего адреса и отвечает так, как настроен проект: `--unknown-email refuse` — 403, `allow` — 400; sign-in by password — `--sign-in password` |
| drawn form             | every `'form'` address of `stack.openPages` answers a guest with the form in its HTML; no such address — no line                                                   |
| туннель Sentry         | Sentry принимает отчёт с ключом проекта                                                                                                                            |
| защитные заголовки     | на месте, `frame-ancestors` — из `stack.headers`                                                                                                                   |
| поисковики             | `X-Robots-Tag` — по `stack.search`                                                                                                                                 |
| сборка                 | одна и та, что названа: `--build` — начало коммита (`SENTRY_RELEASE`) или номера сборки (`x-app-build-id`), от 7 знаков                                            |

Код `0` (`passed`) — сломанного нет, `1` (`failed`) — есть, `2` (`unknown`) — сайт не ответил или команда позвана не так. Пропущенное (`–`)
сайт не роняет: в строке сказано, чего не хватило.

`.tmp/check-live/result.json`:

```ts
interface LiveResult {
  verdict: 'passed' | 'failed' | 'unknown'
  problem?: string
  live?: { address: string; build?: string; release?: string; stack?: string }
  checks: { name: string; state: 'ok' | 'failed' | 'skipped'; detail: string }[]
}
```

- Письмо уйти не может: ручку кода спрашивают негодным адресом (`check`), при любой настройке входа. Ни человека, ни сессии, ни кода не
  появляется; след один — единица в пределе писем (`codeQuota`) на этот адрес, и после десяти проверок за час строка станет пропущенной. Событие
  в Sentry не заводится: отчёт пустой.
- Without the browser Sentry a site does not name its commit, and `--build <commit>` is skipped in words. Give the number of the build instead, from
  `.output/public/_nuxt/builds/latest.json` of the image.
- Свои ключи держите в скрипте проекта, а `--build` дописывайте:
  `"check:live": "nuxt-stack check:live https://my-app.example.com --closed /api/orders --unknown-email refuse"`, затем
  `bun run check:live --build $COMMIT`.
