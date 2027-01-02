/* What `nuxt-stack check` runs. Separate from the command itself: the pre-push guards read the same list. */

const FAST = ['fmt:check', 'lint', 'typecheck', 'lint:vue', 'test:unit', 'test:component']
const HEAVY = ['test:integration', 'test:e2e']

type Scripts = Readonly<Record<string, unknown>>

export interface CheckSteps {
  /** Run in parallel. */
  fast: string[]
  /** Only with `--full`, after the fast ones are green, and one at a time: they share the test stand and database. */
  heavy: string[]
}

/** The project's steps: the common ones it has, plus `own` — its own, from `package.json`: `"nuxt-stack": { "check": ["test:docs"] }`; `but` are run
 * elsewhere. */
export function checkSteps(scripts: Scripts, own: readonly string[], but: readonly string[] = []): CheckSteps {
  const present = (names: readonly string[]): string[] => names.filter((name) => name in scripts && !but.includes(name))
  return { fast: [...new Set([...present(FAST), ...own.filter((name) => !but.includes(name))])], heavy: present(HEAVY) }
}

/** `--but fmt:check,test:docs`: steps that run on the machine where the whole checkout lies. */
export const butOf = (value: string | undefined): string[] => value?.split(',').filter(Boolean) ?? []

/** The command with the script text in place of `bun run <name>`, and everything it runs in place of `nuxt-stack check`. */
export function expandScripts(command: string, scripts: Scripts, own: readonly string[]): string {
  const expand = (text: string, depth = 0): string =>
    depth > 5
      ? text
      : text
          .replaceAll(/\bnuxt-stack check(?![\w:-])(?<flags>(?: --but[ =][\w:,.-]+| --\w+)*)/gu, (_, flags: string) => {
            const but = butOf(/ --but[ =](?<steps>\S+)/u.exec(flags)?.groups?.steps)
            const { fast, heavy } = checkSteps(scripts, own, but)
            const steps = flags.includes(' --full') ? [...fast, ...heavy] : fast
            return expand(steps.map((step) => `bun run ${step}`).join(' && '), depth + 1)
          })
          /* Bun puts the flags at the end of the script. */
          .replaceAll(
            /\bbun (?:--bun )?run (?<name>[\w:.-]+)(?<flags>(?: --but[ =][\w:,.-]+)?)/gu,
            (whole, name: string, flags: string) =>
              name in scripts ? expand(String(scripts[name]) + flags, depth + 1) : whole,
          )
  return expand(command)
}
