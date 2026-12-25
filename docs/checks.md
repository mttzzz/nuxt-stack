# Линт, формат и типы

У всех проектов одни команды, одни правила и под проверкой весь код: «зелено» у одного значит то же, что у другого. У проекта на этом пакете за этим
следят гарды `checkScripts`, `lintConfig` и `formatConfig`, остальные берут то же копией.

## Все проверки разом: `nuxt-stack check`

```jsonc
// package.json
"scripts": { "check": "nuxt-stack check" },
// Свои проверки — имена из scripts. Необязательно.
"nuxt-stack": { "check": ["test:docs", "typecheck:services"] },
```

```yaml
# lefthook.yml: один шаг вместо пяти–семи
pre-push:
  jobs:
    - run: LANE_PLACE=<машина с полным чекаутом> sh scripts/hook-run.sh bun run check
```

Запускает то, что у проекта есть из `fmt:check`, `lint`, `typecheck`, `lint:vue`, `test:unit`, `test:component`, и свои. Идут они разом (`lint:vue` goes after `typecheck`, they share a cache), поэтому видны
все ошибки сразу. С **`--full`** — ещё `test:integration` и `test:e2e`, по очереди и только на зелёных быстрых; стенд из `test/stack.ts` поднимает сама,
один на оба набора.

```
✓ fmt:check        0.9 с
✗ lint             4.1 с
    app/pages/index.vue:12:3: Promises must be awaited … [Error/typescript(no-floating-promises)]
    весь вывод: .tmp/check/lint.log
✓ test:unit        6.3 с, тестов 412, пропущено 83
КРАСНО: lint — проверок 3, тестов 412, пропущено 83 (имена в .tmp/check/result.json), 7 с, коммит 1a2b3c4 и незакоммиченное
```

- **Верить последней строке и коду выхода:** 0 — проверено всё и всё зелено, 1 — красное, 3 — nothing is red, but not everything lies here, 130 — прервали. Конвейер код съедает: `nuxt-stack check | tail`
  «зелен» всегда. Вывод и так короткий, полный журнал каждого шага — в `.tmp/check/<шаг>.log`.
- **Программе — `.tmp/check/result.json`,** поля ниже. Прерванная проверка файла не оставляет.
- **Пропущенные тесты посчитаны и названы.** У Playwright — с причиной из `test.skip(условие, 'причина')`; у `bun test` причину пишите в названии. Со
  `--only-failures` Bun имён не печатает, остаётся число.
- **Забытый `.only` — ошибка:** тесты идут с `CI=1`, а Playwright — с `forbidOnly`.
- **«ПРОВЕРЕНО НЕ ВСЁ»** — в этой копии нет файлов, которые ведёт git: документы на другую машину дорожка не возит, а формат того, чего нет, всегда
  верен. Код — 3, и хук отправку остановит. Удалили файл сами — `git rm`; не приехал — остальное уже проверено, повторите там, где лежит весь чекаут,
  один `bun run fmt:check`.
- Ctrl+C and a closed window stop everything it started, browsers and servers in sessions of their own included. One exception: a stand build that
  has begun is [finished first](tests.md#стенд), and the next run gets it ready.

### `result.json`

Имена полей — договор: на них опираются программы, меняются они только с мажором.

| Поле      | Что в нём                                                                                                              |
| --------- | ---------------------------------------------------------------------------------------------------------------------- |
| `outcome` | `green`; `red` — есть упавший шаг; `incomplete` — упавших нет, но проверено не всё                                     |
| `commit`  | полный номер проверенного коммита; на другой машине — настоящего, а не её снимка                                       |
| `dirty`   | было ли поверх него незакоммиченное, хотя бы в начале или в конце                                                      |
| `missing` | файлы, которые ведёт git, а на диске их нет; на другой машине — одна строка словами                                    |
| `notRun`  | шаги, до которых не дошло: тяжёлые при красных быстрых, все — когда не собрался `.nuxt`                                |
| `steps`   | шаги по порядку: `step`, `code`, `seconds`, а у тестов ещё `passed`, `failed`, `skipped` и `skips` — имена пропущенных |

`incomplete` с пустым `notRun` закрывает один `bun run fmt:check` там, где лежит весь чекаут.

### `nuxt-stack prepare`

То же, что `nuxt prepare`, но только когда `.nuxt` от этого изменится: сменились `nuxt.config.ts` и всё, что он импортирует, модули, зависимости, имена
файлов в `app`, `server` и `shared`, код для автоимпорта, `definePageMeta`, переменные окружения, которые читает конфиг. Правка шаблона, тела компонента или
ручки подготовки не требует. Отпечаток лежит в самом `.nuxt`: удалили каталог — подготовит заново. Подходит и для `postinstall`. Не сторожит он один файл,
`nuxt-icon-client-bundle.mjs`: набор иконок из шаблонов читают только `build` и `dev`, а они собирают его сами.

## Команды

```jsonc
// package.json, scripts
"fmt": "bun fmt --no-script",
"fmt:check": "bun fmt --no-script --check",
"lint": "bun lint --no-script --type-aware -f unix",
"lint:fix": "bun lint --no-script --fix --type-aware --type-check -f unix",
// проект с Vue
"lint:vue": "vue-typecheck lint -p .nuxt/tsconfig.app.json",
```

Типы — по устройству проекта:

| Проект       | `typecheck`                                                                            |
| ------------ | -------------------------------------------------------------------------------------- |
| Nuxt         | `nuxt-stack prepare && bun run typecheck:ts && bun run typecheck:vue`                  |
| Vue без Nuxt | `bun check --no-script && vue-typecheck -p tsconfig.json --checker bun`                |
| без Vue      | `bun check --no-script`, а проектов TypeScript несколько — по команде с `-p` на каждый |

```jsonc
// Nuxt
"typecheck:ts": "bun check --no-script -p .nuxt/tsconfig.server.json && bun check --no-script -p .nuxt/tsconfig.shared.json && bun check --no-script -p .nuxt/tsconfig.node.json",
"typecheck:vue": "vue-typecheck -p .nuxt/tsconfig.app.json --checker bun"
```

- **`--no-script` обязателен**: без него `bun check` и `bun lint` запускают одноимённый скрипт проекта, и проверка зелёная, ничего не проверив.
- **`lint:fix` — без `--fix-suggestions`**: он меняет поведение. Забытый `await` закрывает словом `void`, и проверка по-прежнему ничего не ждёт; копию
  `{ ...item, id }` в `map` превращает в `Object.assign(item, { id })`, и меняется исходный объект.
- Своё — в конец общей команды, через `&&`: `… && bun run typecheck:packages`.
- В pre-push (`lefthook.yml`) без условий идёт `nuxt-stack check` или по отдельности `fmt:check`, `lint`, `typecheck` и `lint:vue`. Последний — после
  `typecheck`: тот пересобирает `.nuxt`. Пуш мимо хука — в той команде, без которой не выкатывают.
- **Формат закрепите за машиной, где лежат все файлы:** `LANE_PLACE=<машина> sh scripts/hook-run.sh bun run check` (или `bun run fmt:check`). В копию на
  другой машине `AGENTS.md` и `docs/` не ездят, и сам `fmt:check` там зелёный при любом их формате. То же — любой шаг, который читает документы.
- **`@types/bun` — не ниже 1.5.0.** По типам 1.4 `expect(…).rejects` и `.resolves` ничего не возвращают, и `await-thenable` просит убрать нужный `await`.
- `eslint`, `prettier`, `oxlint`, `oxfmt`, `vue-tsc` не нужны. `@mttzzz/vue-typecheck` у всех одной версии, её называет гард: `v0.3.1`.

## Правила линта

```jsonc
// .oxlintrc.json проекта на пакете
{
  "extends": ["./node_modules/@mttzzz/nuxt-stack/oxlint.json"],
  "env": { "browser": true, "node": true, "es2025": true },
  "options": { "reportUnusedDisableDirectives": "error" },
  "ignorePatterns": ["node_modules", ".nuxt", ".output", "dist"],
}
```

Плагины, категории и правила — общие. `env`, `ignorePatterns` и `options.reportUnusedDisableDirectives` через `extends` не приезжают: без них проект молча
линтуется слабее.

**Без пакета** положите `oxlint.json` рядом под именем `oxlint.base.json`, байт в байт, и расширяйте его: `"extends": ["./oxlint.base.json"]`. Своё — только в
`.oxlintrc.json`: тогда расхождение видно сравнением файлов.

**Программа командной строки или служба без Nuxt** берёт ещё `oxlint.program.json` (копия — `oxlint.program.json`), вторым:
`"extends": ["./oxlint.base.json", "./oxlint.program.json"]`. Он разрешает `no-console` и `no-await-in-loop`: печать — ответ программы, а опрос с паузой и шаги по
очереди — её работа. На сервере Nuxt оба правила ловят настоящее, там он не нужен.

**Общее не ослабляют.** Строже и под свой код — можно: запрет импорта, список разрешённых имён. Снятое или пониженное до `warn` правило гард просит вернуть или
назвать с причиной: `lintConfig: { weakened: { 'no-console': 'службы в services/ печатают ответ' } }`; само правило снимайте в `overrides` на нужный каталог, а не
на весь проект. Ослабление настройкой (`"threshold": 400`) гард не видит. `typescript/no-unsafe-type-assertion` строгое у всех: чужой JSON разбирают схемой или
проверкой, а не `as`.

**`.vue` проверяют две команды.** `bun lint --type-aware` (Bun 1.5) выполняет там только синтаксические правила: забытый `await` в компоненте он не назовёт и
об этом не скажет. Остальные выполняет `lint:vue` — по тому же `.oxlintrc.json`, в блоках `<script>`. Отключить его строкой нельзя: `bun lint` счёл бы
комментарий лишним. Код, которому нужно исключение, живёт в `.ts`.

**Под проверкой весь код, тесты и скрипты тоже.** Исключить можно `node_modules`, `.nuxt`, `.output`, `dist`, `.tmp`, `.lane`, `.data`, `drizzle`, `**/*.md`;
остальное — с причиной: `lintConfig: { ignored: { 'vendor/**': 'копия чужого кода, правят её там' } }`. В `test/`, `tests/`, `scripts/`, `*.test.ts` и `*.test.tsx` общий
конфиг снимает только то, что в них норма: `no-await-in-loop`, `no-console`, `no-empty-pattern`, `no-underscore-dangle`, `no-unsafe-type-assertion`,
`unbound-method`, `consistent-function-scoping`.

## Формат

`.oxfmtrc.json` наследовать нечем: файл остаётся в проекте и повторяет `src/test/guards/oxfmtrc.json`. Свои элементы `ignorePatterns` и `overrides` и новые
ключи — можно.

## Как перевести проект

1. Команды, конфиги, `lefthook.yml`.
2. **`no-floating-promises` в тестах — первым и руками, через `await`.** Свой помощник без `await` зелёный при любой поломке; после `await` тест может
   покраснеть, и это найденная ошибка. Просмотреть и готовые `void …` в тестах: их могла поставить прежняя автоправка.
3. `bun run lint:fix`, затем `bun run fmt` и `bun run typecheck`. Дифф прочитать: автоправка бывает не про то и ломает типы — `expect<unknown>(x)` теряет
   аргумент (пишите `expect(x).toEqual<unknown>(y)`), `new Set(…)` встаёт под тип массива, пропадает нужное `as unknown`. Просят снять `'a' as Kind`
   внутри `reactive({ … })` — тип сузился бы до строки: пишите `reactive<Form>({ … })`.
4. Лишние комментарии `oxlint-disable`: `bun <пакет>/scripts/drop-unused-directives.ts` из корня проекта, где `<пакет>` — копия этого репозитория.
5. Остальное — правкой кода. Отключение в строке — с причиной.
6. Чистка поведения не меняет. Нашли ошибку в коде — отдельный коммит.
