# Rollout: what will change and is the site alive

Two commands with no sign-in and no writes: `compare` before a rollout, `check:live` after it. Call both from the project root; both put the result into a file for
a robot.

```sh
bun run build
nuxt-stack compare https://my-app.example.com                  # .output against the production site
nuxt-stack check:live https://my-app.example.com --build 1f2e3d4 --closed /api/orders --unknown-email refuse
```

## Will the build give a visitor something different — `compare`

Compares what reaches a guest's browser: the response code, headers, the text of pages, and files. Pages are the home page, sign-in, an unknown address, everything from
`sitemap.xml` and the `Allow` lines in `robots.txt`, former addresses with a `redirect` in the `routeRules` of the project (`/old/**` is asked as `/old/check`); files are everything from `.output/public` and whatever the production site links to. Append your own paths at the end:
`nuxt-stack compare https://my-app.example.com /price /docs`.

The command does not build: only the deployment knows what a build has to be. The first line above prepares it, with the same `nuxt build` the
image runs. It needs no Sentry token: the browser files are the same with it and without. Add the variables your deployment passes to its
own build. No build, sources edited after it, or a build made by the test stand (values from `.env.test`) — code `3` and that very line in the
answer: an earlier build would match the site and pass for the new one.

| Code | `verdict` | What it means                                                                                                        |
| ---- | --------- | -------------------------------------------------------------------------------------------------------------------- |
| `0`  | `same`    | the visitor will get the same thing                                                                                  |
| `1`  | `changed` | will get something different: what exactly, in words and with addresses                                              |
| `2`  | `unknown` | the comparison failed: the site is silent, a rollout is in progress, the build did not start or was made differently |
| `3`  | `unbuilt` | nothing to compare: there is no build of the current sources                                                         |

The build number, release, package version, build time, CDN address, and the headers set by the gateway, compression and the clock do not count as differences.

`.tmp/compare/result.json`:

```ts
interface CompareResult {
  verdict: 'same' | 'changed' | 'unknown' | 'unbuilt'
  problem?: string // why the comparison failed
  live?: { address: string; build?: string; release?: string; stack?: string }
  next?: { address: string; build?: string; release?: string; stack?: string }
  versions?: string[] // package versions after the production one, up to and including this one
  changes: { kind: string; text: string; paths: string[] }[]
  pages: number
  files: number
}
```

`kind` is `status`, `header`, `page` (one change for each place), `script` (the code of an inline script of the package, `data-nuxt-stack`: no word of the page), `ahead` (how many files of the build the browser is told to fetch ahead: speed, not
looks), `styles` (the same styles in a different order), `file-new`, `file-gone`, `file-changed` and `file-overwritten`: different content
under the former name. The last is worse than a new name — the browser keeps such a file for a year, and for a returning person the old one will be applied over the
new ones.

- The server from `.output` is started by the command itself, in the environment of the stand (`test/stack.ts`), and without one in the environment of the command. It needs no real keys: a check of your
  own that stops the server without them should let `NUXT_TEST_MODE=1` through, the command sets it.
  Pass to the command your own `NUXT_PUBLIC_*` that the rollout sets on the pod: they are in the page.
- A `<meta>` the server writes only where the pod has something the stand has not (a variable, a state of the database) is marked by you: `<meta name="my-live" content="/live"
  data-runtime>`. Such a tag is left out on both sides, its text and its absence. Never put the mark on what people or search engines see: a title, `robots`, a
  description. The rollout that adds the mark is still red once: the production page has the tag without it.
- The code of pages behind sign-in is compared: it is in the browser files. But what changes only on the server — endpoint responses, emails, jobs — the command does not see.
  So `0` is an answer about the visitor, not permission to skip reading `CHANGELOG.md`.
- `--with` — compare with something else: `https://stage.example.com` (files are then found only by links) or the directory of a ready build. Whether that one is older than
  the sources, the command does not check.

## Is the site alive — `check:live`

One line per check. The command takes what to expect from the project's `nuxt.config.ts` and `package.json`.

| Check                 | What it must be                                                                                                                                                                                 |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| readiness             | `/api/health/ready` answers `ready`; if there is no such probe, `/api/health` answers 200                                                                                                       |
| home page             | 200                                                                                                                                                                                             |
| entry file, chunk     | arrive compressed and with a one-year cache, from the same place the browser takes them                                                                                                         |
| unknown chunk         | 404 without cache                                                                                                                                                                               |
| closed endpoint       | `--closed /api/orders` answers a guest 401                                                                                                                                                      |
| closed in Better Auth | other people's sessions and the list of people — 404                                                                                                                                            |
| sign-in form          | the code endpoint lets in from its own address and answers as the project is configured: `--unknown-email refuse` — 403, `allow` — 400; sign-in by password — `--sign-in password`              |
| drawn form            | every `'form'` address of `stack.openPages` answers a guest with the form in its HTML; no such address — no line                                                                                |
| pictures              | `<img>` and the icons of the tab in the home page, the `'form'` pages and the paths of `stack.search` arrive as pictures, from the site or from its CDN; those of other sites are not asked for |
| Sentry tunnel         | Sentry accepts a report with the project key                                                                                                                                                    |
| security headers      | in place, `frame-ancestors` from `stack.headers`                                                                                                                                                |
| search engines        | `X-Robots-Tag` according to `stack.search`                                                                                                                                                      |
| build                 | a single one and the one named: `--build` is the start of the commit (`SENTRY_RELEASE`) or of the build number (`x-app-build-id`), at least 7 characters                                        |

Code `0` (`passed`) — nothing is broken, `1` (`failed`) — something is, `2` (`unknown`) — the site did not answer or the command was called wrongly. A skipped check (`–`)
does not fail the site: the line says what was missing.

`.tmp/check-live/result.json`:

```ts
interface LiveResult {
  verdict: 'passed' | 'failed' | 'unknown'
  problem?: string
  live?: { address: string; build?: string; release?: string; stack?: string }
  checks: { name: string; state: 'ok' | 'failed' | 'skipped'; detail: string }[]
}
```

- No email can be sent: the code endpoint is asked with an invalid address (`check`), under any sign-in setting. No person, session or code
  is created; there is one trace — one unit in the email limit (`codeQuota`) for that address, and after ten checks within an hour the line becomes skipped. No event
  is created in Sentry: the report is empty.
- Without the browser Sentry a site does not name its commit, and `--build <commit>` is skipped in words. Give the number of the build instead, from
  `.output/public/_nuxt/builds/latest.json` of the image.
- Keep your own flags in the project's script, and append `--build`:
  `"check:live": "nuxt-stack check:live https://my-app.example.com --closed /api/orders --unknown-email refuse"`, then
  `bun run check:live --build $COMMIT`.
