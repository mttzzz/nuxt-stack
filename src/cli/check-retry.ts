/* THE SECOND TRY of `nuxt-stack check --retry`: how to name the files of the failed tests to a script of the project. A script is a chain
   of commands: arguments are added to the one that failed, and those after it, which have not run at all, follow as they are. */
export type TestRunner = 'bun' | 'playwright'

/** A part of a script between two `&&`. */
export interface ScriptCommand {
  text: string
  /** Undefined for a command that runs no tests. */
  runner: TestRunner | undefined
}

/**
 * The commands of a test suite. Undefined for a step that is not one, and for a script the second try cannot take apart.
 * `expand` puts the text of a script in place of `bun run <name>`.
 */
export function suiteCommands(
  step: string,
  script: string,
  expand: (command: string) => string,
): ScriptCommand[] | undefined {
  if (!/^test:(?:unit|component|integration|e2e)$/u.test(step)) return undefined
  const commands: ScriptCommand[] = []
  for (const part of script.split('&&')) {
    const text = part.trim()
    /* Quotes that do not close: this `&&` stood inside them. What is left outside must be one plain command. */
    if (/['"`;|&]/u.test(text.replaceAll(/'[^']*'|"[^"]*"/gu, ''))) return undefined
    const runs = expand(text).match(/\bbun (?:--bun )?test(?![\w:-])|\bplaywright test\b/gu) ?? []
    if (runs.length > 1) return undefined
    const [run] = runs
    commands.push({ text, runner: run === undefined ? undefined : run.startsWith('bun') ? 'bun' : 'playwright' })
  }
  return commands.some(({ runner }) => runner !== undefined) ? commands : undefined
}

/** Arguments that leave only these files of a suite; a suite with none of them fails. */
export function onlyFiles(runner: TestRunner, files: ReadonlySet<string>): string[] {
  if (runner === 'playwright') {
    /* The trace and the pictures of the first try stay where the project keeps them. */
    return [...Array.from(files, (file) => `/${RegExp.escape(file)}$`), '--output=.tmp/check/retry']
  }
  /* A path would be added to those of the script. So everything else is ignored, and the directories on the way are named
     too: an ignored one is not entered. */
  const kept = new Set<string>()
  for (const file of files) {
    const parts = file.split('/')
    for (const index of parts.keys()) kept.add(parts.slice(0, index + 1).join('/'))
  }
  return [
    `--path-ignore-patterns=!{${Array.from(kept, (path) => path.replaceAll(/[[\]{}()*?!,\\]/gu, String.raw`\$&`)).join(',')}}`,
  ]
}
