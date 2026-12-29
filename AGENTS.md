# @mttzzz/nuxt-stack — rules for agents

What the package provides and how to use it is in `README.md`, changes are in `CHANGELOG.md`. This file covers how to change it.

## The repository is public

Code, comments, tests, fixtures, `CHANGELOG.md` and commit messages must contain nothing about the package's users: no names of projects, people
or clients, no addresses, IPs or buckets, no numbers of their issues and PRs, no incident dates. In examples, use `example.com`, `my-app`. Before pushing, look through
`git log -p origin/main..`: what is written can no longer be removed from a public repository's history.

## Code

- **Sources ship without a build.** The consuming project compiles them with its own settings, so relative imports must carry the `.ts` extension, only erasable syntax is allowed
  (no `enum` or `namespace`), and the code must pass `strict` and `noUncheckedIndexedAccess`.
- **A subpath imports only its own peer dependencies.** A project without `pg-boss` does not install `pg-boss`: importing another subpath's optional dependency will break its build.
  The "Also needed" table in `README.md` is a promise.
- **Modules for `bun test`** (all except those the module itself registers) must pull in no Nuxt or Nitro virtual modules:
  projects' unit tests import them.
- **The bus name and the lock key are part of the data.** The `name` of `createJobs` is the key of rows in `pgboss.schedule`: change it and the old schedules run as a second
  copy. Do not change the migrator's default `lockKey`: during a rollout the old and new migrators must see each other.
- **`src/server/entry.ts` replicates the entry of Nitro's `bun` preset.** When you bump `nitro`, the fingerprint test (`upstream.ts`) goes red: compare the files,
  port the upstream edits, update the version and hash.
- **Components use Tailwind and Nuxt UI classes.** `src/defaults/package-classes.ts` shows them to the project, and only from `.vue`: a class written
  in a `.ts` file may be missing from its styles. Import Nuxt UI components by name from `#components`: that import is how their themes are found.
- **What agents read is in English, what people see in a portal is in Russian.** Comments, test names, guard messages, `docs/`, `CHANGELOG.md` and
  commit messages: new text is in English. Old Russian text is not translated in bulk — rewrite a passage in English when you change it.
- A comment gives only the reason the code does not show, without the history of edits.
- Less code is better. Keep what only one project needs in that project; add an option only when there really are two values.

## Testing

- Checks are as in "Development" in `README.md`; tests take Postgres, Redis, S3 and Chromium from the environment.
- A single part: `bun test ./test/<part> --isolate --timeout 120000`.
- **A safeguard must be proven by breaking it:** remove it from the code and make sure the test goes red. A check that stays green when the safeguard is broken protects nothing.
- The real thing over a fake: building the fixture and running its server, Postgres, a browser. Fakes are only for third-party APIs and for failures.
- The test build and server run in different modes: the build must be run with `NODE_ENV=production`, otherwise what is checked is not what goes to production.
- **In a project before release:** Bun installs a `file:` dependency as a copy, so after each package edit sync `src/` into the project's `node_modules`
  (`rsync -a --delete`).

## Release

Projects are always on the latest version, so a release is finished when all of them are on it, not when the tag is set. After the tag nobody waits for anyone, and everything
serious must be found before it:

A ready version is never held for the calendar or for the previous one: if the next is ready too, only the next is tagged, and its section says that it carries the skipped one.
The first line under its heading tells the version robot whether it may install it («Роботу: можно», «Роботу: нельзя — причина»); a test asks for it.
A change that moves what a project has recorded (the snapshot of `accessTable`, known findings, numbers of the first screen) makes its test red, and
`consumers.ts` does not run that test: such a version is «можно, кроме тех, у кого …».
The sign named there is searched for in the code of each project: take a name only the package has (`liveTables`, `defineVoice`), never an ordinary word.
A project skips versions the same way. Small fixes are gathered into one release, and a part that is not ready moves to the next one instead of holding this one.

1. Before the tag: `bun scripts/consumers.ts <commit> $(scripts/lagging.sh <checkouts> --dirs)` — types, linter and unit tests of each project; with
   `<directory>=https://site` also what a visitor of that site would get, which the robot stops on. Then the project
   that asked for the change runs the commit through its full checks; if nobody asked for the release, choose the project that runs it yourself.
2. If what people see changes, show a "now / after" comparison before the tag and get approval. One for all projects: part of what they see is shared.
   Approval of the previous version does not extend to this one.
3. A version that is «нельзя» for the robot: the final commit goes to everyone while CI is still running, and a project whose own run is green rolls out on the hash without waiting for the tag.
   Only a guard or a test changed after that — say so, and nobody repeats the full run.
4. Tag, and then by the line for the robot:
   - «Роботу: можно»: the robot alone raises it, everywhere. Do not hand out its hash and do not ask anyone to roll it out: a session beside the robot rolls out twice.
     Ask only for a tag in place of a pinned commit, the robot leaves those projects alone.
   - «Роботу: нельзя»: a message to everyone at once: what changed specifically for them and what to fix. Look at their code before writing it: `CHANGELOG.md`
     describes the package, not them. Each rolls out as soon as its checks are green; if someone has not installed the previous version yet, they will skip over it.
5. A production defect in one project: stop the others, release the fix immediately.
6. `scripts/lagging.sh <checkouts>` names the laggards, `--overdue` only those behind for more than a day: a watch stands on that one. It builds the project list from their `package.json`,
   use it for the mailing too: a hand-written list lost new ones.

Between releases finished commits are pushed at once to the branch `feat/next` (`push-starts` says that it starts nothing); `main` moves with a release only, so that it is
always what the last tag holds.

Follow "Development" in `README.md`. Set the tag only on a commit with green CI and never move it: projects pin it in `bun.lock`. A change after which
a project has to change something on its side is a major, with `CHANGELOG.md` saying what exactly. The exception is a new guard rule: the project goes red in tests, not in
production, so a minor and a line on what to do are enough.
