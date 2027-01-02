# Lint, format and types

All projects must have the same commands and the same rules, and all code must be checked: "green" in one means the same as in another. In a project on this package the `checkScripts`, `lintConfig` and `formatConfig` guards
enforce this; in the others, copy the same setup by hand.

## All checks in one go: `nuxt-stack check`

```jsonc
// package.json
"scripts": { "check": "nuxt-stack check" },
// Your own checks — names from scripts. Optional.
"nuxt-stack": { "check": ["test:docs", "typecheck:services"] },
```

```yaml
# lefthook.yml: the format where all files lie, everything else where the copy lives
pre-push:
  piped: true
  jobs:
    - run: LANE_PLACE=<machine with a full checkout> sh scripts/hook-run.sh bun run fmt:check
    - run: sh scripts/hook-run.sh bun run check --but fmt:check
```

`--but fmt:check,test:docs` leaves out the steps that run elsewhere: the format, and whatever else of yours reads `AGENTS.md` and `docs/`. With the format left out, files that did not
travel to this machine are no gap. Where no copy ever lives on another machine, one line does: `LANE_PLACE=<machine> sh scripts/hook-run.sh bun run check`.

Runs whichever of `fmt:check`, `lint`, `typecheck`, `lint:vue`, `test:unit`, `test:component` the project has, plus its own. They run in parallel (`lint:vue` goes after `typecheck`, they share a cache), so all
errors are visible at once. With **`--full`** it also runs `test:integration` and `test:e2e`, one after the other and only if the fast ones are green; it brings up the test stand from `test/stack.ts` itself,
one for both suites.

```
✓ fmt:check        0.9 с
✗ lint             4.1 с
    app/pages/index.vue:12:3: Promises must be awaited … [Error/typescript(no-floating-promises)]
    весь вывод: .tmp/check/lint.log
✓ test:unit        6.3 с, тестов 412, пропущено 83
КРАСНО: lint — проверок 3, тестов 412, пропущено 83 (имена в .tmp/check/result.json), 7 с, коммит 1a2b3c4 и незакоммиченное
```

- **Trust the last line and the exit code:** 0 — everything was checked and everything is green, 1 — red, 3 — nothing is red, but not everything lies here, 130 — interrupted. A pipe swallows the code: `nuxt-stack check | tail`
  is always "green". The output is short as it is; the full log of each step is in `.tmp/check/<step>.log`.
- **For a program: `.tmp/check/result.json`,** fields below. An interrupted check leaves no file.
- **Skipped tests are counted and named.** For Playwright — with the reason from `test.skip(условие, 'причина')`; for `bun test` write the reason in the test name. With
  `--only-failures` Bun prints no names, only the number remains.
- **`--retry` is for a program that rolls versions out:** up to three failed tests of a suite (`test:unit`, `test:component`, `test:integration`, `test:e2e`) get a second try, their files whole
  and alone, after the other steps. Green the second time — the step is green, and the tests are named under `flaky`: they are to be mended, not forgotten. Still red — `fails` names only those that have not passed the second time either, `flaky` the others. No second try when anything else is
  red, when the failure is not a named test (a crash, an error outside the tests) or when the suite stopped early. The log of the second try is `.tmp/check/<step>-retry.log`, the first one stays.
  In a script of several commands (`… && …`) the second try begins with the one that failed, and those after it run for the first time.
  In your own hook leave the flag out: a test that depends on luck must be seen.
- **A forgotten `.only` is an error:** tests run with `CI=1`, and Playwright with `forbidOnly`.
- **«ПРОВЕРЕНО НЕ ВСЁ»** — this copy lacks files that git tracks: the lane does not carry documents to another machine, and the format of what is not there is always
  correct. The code is 3, and the hook will stop the push. If you deleted a file yourself — `git rm`; if it did not arrive — the rest is already checked, repeat just
  `bun run fmt:check` where the whole checkout lies.
- Ctrl+C and a closed window stop everything it started, browsers and servers in sessions of their own included. One exception: a stand build that
  has begun is [finished first](tests.md#stand), and the next run gets it ready.

### `result.json`

The field names are a contract: programs rely on them, so change them only with a major version.

| Field         | What it holds                                                                                                                                                                                                                                             |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `outcome`     | `green`; `red` — a step failed; `incomplete` — no step failed, but not everything was checked                                                                                                                                                             |
| `commit`      | full hash of the checked commit; on another machine — of the real one, not of its snapshot                                                                                                                                                                |
| `dirty`       | whether there was anything uncommitted on top of it, at least at the start or at the end                                                                                                                                                                  |
| `missing`     | files that git tracks but that are not on disk; on another machine — a single line in words                                                                                                                                                               |
| `notRun`      | steps that were not reached: the heavy ones when the fast ones are red, all of them when `.nuxt` failed to build. Of a suite of several commands (`a && b`) also those after the red one: `test:e2e: playwright test --grep @serial`                      |
| `elsewhere`   | the steps left out by `--but`: they run on another machine                                                                                                                                                                                                |
| `steps`       | steps in order: `step`, `code`, `seconds`, and for tests also `passed`, `failed`, `skipped`, `skips` and `fails` — names of the skipped and failed ones, `file › test`; with `--retry` also `flaky` — names of those that were green only the second time |
| `firstScreen` | what `firstScreenTest` measured in this run, green or red, page by page: `{ "/orders/[id]": { js, css, font, steps } }`, kilobytes over the network and waits in a row; absent when nothing was measured                                                  |

`incomplete` with an empty `notRun` is closed by just `bun run fmt:check` where the whole checkout lies.

### `nuxt-stack prepare`

The same as `nuxt prepare`, but only when `.nuxt` would change from it: a change in `nuxt.config.ts` and everything it imports, modules, dependencies, file
names in `app`, `server` and `shared`, code for auto-import, `definePageMeta`, environment variables that the config reads. Editing a template, a component body or
an endpoint needs no preparation. The fingerprint is kept in `.nuxt` itself: delete the directory and it prepares anew. Also suitable for `postinstall`. There is one file it does not watch,
`nuxt-icon-client-bundle.mjs`: only `build` and `dev` read the icon set from templates, and they build it themselves.

## Commands

```jsonc
// package.json, scripts
"fmt": "bun fmt --no-script",
"fmt:check": "bun fmt --no-script --check",
"lint": "bun lint --no-script --type-aware -f unix",
"lint:fix": "bun lint --no-script --fix --type-aware --type-check -f unix",
// project with Vue
"lint:vue": "vue-typecheck lint -p .nuxt/tsconfig.app.json",
```

Types — according to the project's setup:

| Project          | `typecheck`                                                                                    |
| ---------------- | ---------------------------------------------------------------------------------------------- |
| Nuxt             | `nuxt-stack prepare && bun run typecheck:ts && bun run typecheck:vue`                          |
| Vue without Nuxt | `bun check --no-script && vue-typecheck -p tsconfig.json --checker bun`                        |
| without Vue      | `bun check --no-script`, and with several TypeScript projects — one command with `-p` for each |

```jsonc
// Nuxt
"typecheck:ts": "bun check --no-script -p .nuxt/tsconfig.server.json && bun check --no-script -p .nuxt/tsconfig.shared.json && bun check --no-script -p .nuxt/tsconfig.node.json",
"typecheck:vue": "vue-typecheck -p .nuxt/tsconfig.app.json --checker bun"
```

- **`--no-script` is required**: without it `bun check` and `bun lint` run the project's script of the same name, and the check is green having checked nothing.
- **`lint:fix` without `--fix-suggestions`**: that flag changes behaviour. It closes a forgotten `await` with the word `void`, and the check still waits for nothing; it turns a
  `{ ...item, id }` copy in `map` into `Object.assign(item, { id })`, and the original object changes.
- Add your own to the end of the shared command, via `&&`: `… && bun run typecheck:packages`.
- Pre-push (`lefthook.yml`) must unconditionally run `nuxt-stack check`, or `fmt:check`, `lint`, `typecheck` and `lint:vue` separately. The last one must go after
  `typecheck`: that one rebuilds `.nuxt`. For a push that bypasses the hook, put them also in the command without which nothing is rolled out.
- **Pin the format, and only it, to the machine that has all the files:** `LANE_PLACE=<machine> sh scripts/hook-run.sh bun run fmt:check`, the rest by `check --but fmt:check`. `AGENTS.md` and `docs/` do not travel to a copy on
  another machine, and `fmt:check` itself is green there whatever their format. The same goes for any step that reads documents.
- **`@types/bun`: 1.5.0 or higher.** With the 1.4 types `expect(…).rejects` and `.resolves` return nothing, and `await-thenable` asks you to remove a needed `await`.
- `eslint`, `prettier`, `oxlint`, `oxfmt`, `vue-tsc` are not needed. `@mttzzz/vue-typecheck` must be the same version everywhere, the guard names it: `v0.3.1`.

## Lint rules

```jsonc
// .oxlintrc.json of a project on the package
{
  "extends": ["./node_modules/@mttzzz/nuxt-stack/oxlint.json"],
  "env": { "browser": true, "node": true, "es2025": true },
  "options": { "reportUnusedDisableDirectives": "error" },
  "ignorePatterns": ["node_modules", ".nuxt", ".output", "dist"],
}
```

Plugins, categories and rules are shared. `env`, `ignorePatterns` and `options.reportUnusedDisableDirectives` do not come through `extends`: without them the project is silently
linted more weakly.

**Without the package** put `oxlint.json` next to the config under the name `oxlint.base.json`, byte for byte, and extend it: `"extends": ["./oxlint.base.json"]`. Your own settings go only in
`.oxlintrc.json`: then a divergence is visible by comparing files.

**A command-line program or service without Nuxt** also takes `oxlint.program.json` (a copy — `oxlint.program.json`), as the second one:
`"extends": ["./oxlint.base.json", "./oxlint.program.json"]`. It allows `no-console` and `no-await-in-loop`: printing is the program's response, and polling with a pause and steps taken one
after another are its job. On a Nuxt server both rules catch real problems, it is not needed there.

**Do not relax the shared rules.** Making them stricter and tailored to your code is allowed: an import ban, a list of allowed names. A rule that is removed or lowered to `warn` the guard asks you to restore or
to name with a reason: `lintConfig: { weakened: { 'no-console': 'службы в services/ печатают ответ' } }`; remove the rule itself in `overrides` for the directory that needs it, not
for the whole project. The guard does not see relaxation through a setting (`"threshold": 400`). `typescript/no-unsafe-type-assertion` is strict for everyone: parse foreign JSON with a schema or
a check, not with `as`.

**`.vue` is checked by two commands.** `bun lint --type-aware` (Bun 1.5) runs only the syntactic rules there: it will not name a forgotten `await` in a component and
does not say so. The rest are run by `lint:vue` — by the same `.oxlintrc.json`, in `<script>` blocks. It cannot be disabled with a line: `bun lint` would consider
the comment unnecessary. Keep code that needs an exception in `.ts`.

**All code is checked, tests and scripts too.** You may exclude `node_modules`, `.nuxt`, `.output`, `dist`, `.tmp`, `.lane`, `.data`, `drizzle`, `**/*.md`;
anything else — with a reason: `lintConfig: { ignored: { 'vendor/**': 'копия чужого кода, правят её там' } }`. In `test/`, `tests/`, `scripts/`, `*.test.ts` and `*.test.tsx` the shared
config removes only what is normal there: `no-await-in-loop`, `no-console`, `no-empty-pattern`, `no-underscore-dangle`, `no-unsafe-type-assertion`,
`unbound-method`, `consistent-function-scoping`.

## Format

`.oxfmtrc.json` has no inheritance mechanism: keep the file in the project and make it match `src/test/guards/oxfmtrc.json`. Your own `ignorePatterns` and `overrides` elements and new
keys are allowed.

## How to migrate a project

1. Commands, configs, `lefthook.yml`.
2. **`no-floating-promises` in tests: first and by hand, with `await`.** A helper of your own without `await` is green whatever breaks; after adding `await` the test may
   turn red, and that is a bug found. Also look through the existing `void …` in tests: an earlier autofix may have put them there.
3. `bun run lint:fix`, then `bun run fmt` and `bun run typecheck`. Read the diff: the autofix is sometimes beside the point and breaks types — `expect<unknown>(x)` loses
   its argument (write `expect(x).toEqual<unknown>(y)`), `new Set(…)` ends up with an array type, a needed `as unknown` disappears. If it asks to remove `'a' as Kind`
   inside `reactive({ … })`, the type would narrow to a string: write `reactive<Form>({ … })`.
4. Unneeded `oxlint-disable` comments: `bun <package>/scripts/drop-unused-directives.ts` from the project root, where `<package>` is a copy of this repository.
5. Fix the rest by editing the code. Every inline disable must have a reason.
6. The cleanup must not change behavior. If you found a bug in the code, make a separate commit.
