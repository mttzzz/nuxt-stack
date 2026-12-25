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

/** The project's steps: the common ones it has, plus `own` — its own, from `package.json`: `"nuxt-stack": { "check": ["test:docs"] }`. */
export function checkSteps(scripts: Scripts, own: readonly string[]): CheckSteps {
  const present = (names: readonly string[]): string[] => names.filter((name) => name in scripts)
  return { fast: [...new Set([...present(FAST), ...own])], heavy: present(HEAVY) }
}

/** The command with the script text in place of `bun run <name>`, and everything it runs in place of `nuxt-stack check`. */
export function expandScripts(command: string, scripts: Scripts, own: readonly string[]): string {
  const expand = (text: string, depth = 0): string =>
    depth > 5
      ? text
      : text
          .replaceAll(/\bnuxt-stack check(?![\w:-])(?<full> --full\b)?/gu, (_, full: string | undefined) => {
            const { fast, heavy } = checkSteps(scripts, own)
            const steps = full === undefined ? fast : [...fast, ...heavy]
            return expand(steps.map((step) => `bun run ${step}`).join(' && '), depth + 1)
          })
          .replaceAll(/\bbun (?:--bun )?run (?<name>[\w:.-]+)/gu, (whole, name: string) =>
            name in scripts ? expand(String(scripts[name]), depth + 1) : whole,
          )
  return expand(command)
}
