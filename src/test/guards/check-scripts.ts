import { at, list, record, textAt } from './checkout.ts'
import { defineGuard } from './guard.ts'
import { expandScripts, prePushCommands } from './test-code.ts'

const CHECKS_VUE = 'github:mttzzz/vue-typecheck#v0.3.1'

const typescript = ['server', 'shared', 'node'].map((name) => `bun check --no-script -p .nuxt/tsconfig.${name}.json`)
/* `--no-script`: otherwise `bun lint` and `bun check` run the project's script of the same name,
   and the check is green having checked nothing. */
/* No `--fix-suggestions`: it silences a forgotten `await` with `void`, and the test stays green whatever breaks. */
const COMMANDS: Readonly<Record<string, string>> = {
  fmt: 'bun fmt --no-script',
  'fmt:check': 'bun fmt --no-script --check',
  lint: 'bun lint --no-script --type-aware -f unix',
  'lint:fix': 'bun lint --no-script --fix --type-aware --type-check -f unix',
  /* In `.vue`, `bun lint` itself does not run type-aware rules and says nothing about it. */
  'lint:vue': 'vue-typecheck lint -p .nuxt/tsconfig.app.json',
  typecheck: 'nuxt-stack prepare && bun run typecheck:ts && bun run typecheck:vue',
  'typecheck:ts': typescript.join(' && '),
  'typecheck:vue': 'vue-typecheck -p .nuxt/tsconfig.app.json --checker bun',
}
const BEFORE_PUSH = ['fmt:check', 'lint', 'lint:vue', 'typecheck:ts', 'typecheck:vue']
const REPLACED = /^(?:eslint|oxlint|oxlint-tsgolint|oxfmt|prettier|vue-tsc|@biomejs\/biome)$/u

const isCommand = (command: string, expected: string): boolean =>
  command === expected || command.startsWith(`${expected} && `)

/** Lint, format and types: the same commands in all projects, so "green" in one means the same
 * as in another. Project-specific extras are appended at the end. */
export const checkScriptsGuard = defineGuard('Команды проверок', (project) => ({
  'линт, формат и типы — общими командами'() {
    const scripts = record(at(project.json('package.json'), 'scripts'))
    return Object.entries(COMMANDS)
      .filter(([name, expected]) => !isCommand(String(scripts[name]), expected))
      .map(([name, expected]) => `package.json: scripts.${name}: ${JSON.stringify(expected)}`)
  },
  'перед пушем идут все три'() {
    const steps = prePushCommands(project)
    return BEFORE_PUSH.filter((name) => !steps.some((step) => step.includes(COMMANDS[name] ?? ''))).map(
      (name) => `lefthook.yml: в pre-push нет «bun run ${name}»`,
    )
  },
  /* A lane on another machine does not hold all the files (`AGENTS.md`, `docs/` stay at home),
     and the format of what is absent is always correct. */
  'формат проверяется там, где лежат все файлы'() {
    return list(at(project.yaml('lefthook.yml'), 'pre-push.jobs'))
      .filter((job) => at(job, 'env.LANE_PLACE') === undefined)
      .map((job) => textAt(job, 'run'))
      .filter((run) => run.includes('hook-run.sh') && !/^LANE_PLACE=\S+ |\s--on\s+\S/u.test(run))
      .filter((run) => expandScripts(project, run).includes(COMMANDS['fmt:check'] ?? ''))
      .map((run) => `lefthook.yml: «${run}» — начните с LANE_PLACE=<машина с полным чекаутом>`)
  },
  'других линтеров и форматтеров нет, а .vue проверяет одна версия'() {
    const manifest = project.json('package.json')
    const installed = { ...record(at(manifest, 'dependencies')), ...record(at(manifest, 'devDependencies')) }
    const checker = textAt(installed, '@mttzzz/vue-typecheck')
    return [
      ...Object.keys(installed)
        .filter((name) => REPLACED.test(name))
        .map((name) => `package.json: ${name} — его заменяет встроенное в Bun, уберите`),
      ...(checker === CHECKS_VUE ? [] : [`package.json: @mttzzz/vue-typecheck: "${CHECKS_VUE}"`]),
    ]
  },
}))
