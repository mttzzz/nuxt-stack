/* THE SECOND TRY of `nuxt-stack check --retry`: how to name the files of the failed tests to a script of the project. The
   script is not parsed: arguments are only added to its end. */
export type TestRunner = 'bun' | 'playwright'

/** Undefined for a step that is not a test suite, and for one that mixes the two: the added arguments fit one of them. */
export function testRunnerOf(step: string, command: string): TestRunner | undefined {
  if (!/^test:(?:unit|component|integration|e2e)$/u.test(step)) return undefined
  const isBun = /\bbun (?:--bun )?test(?![\w:-])/u.test(command)
  const isPlaywright = /\bplaywright test\b/u.test(command)
  return isBun === isPlaywright ? undefined : isBun ? 'bun' : 'playwright'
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
