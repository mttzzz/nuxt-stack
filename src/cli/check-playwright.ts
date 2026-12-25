/* ADD-ON TO THE PLAYWRIGHT REPORT: `nuxt-stack check` plugs it in through `PW_TEST_REPORTER`, the project's
   own report stays in place. The summary is in the form of `bun test` lines, so that all suites read the same,
   and includes skip reasons: Playwright itself does not print them. */
import { relative } from 'node:path'

import type { Suite, TestCase } from '@playwright/test/reporter'

export default class CheckReporter {
  #tests: TestCase[] = []

  /** With this answer Playwright calls `onConfigure` before loading the tests. */
  version(): string {
    return 'v2'
  }

  /** Like `CI=1` for `bun test`: a forgotten `.only` is an error. Playwright has no variable for this,
   *  and a flag cannot be appended to the project's script. */
  onConfigure(config: { forbidOnly: boolean }): void {
    config.forbidOnly = true
  }

  onBegin(suite: Suite): void {
    this.#tests = suite.allTests()
  }

  onEnd(): void {
    const skipped = this.#tests.filter((test) => test.outcome() === 'skipped')
    const failed = this.#tests.filter((test) => test.outcome() === 'unexpected').length
    for (const test of skipped) {
      const reason = test.annotations.find(({ type }) => type === 'skip' || type === 'fixme')?.description
      const name = test.titlePath().slice(3).join(' > ')
      console.log(`${relative('', test.location.file)}:\n(skip) ${name}${reason === undefined ? '' : `: ${reason}`}`)
    }
    const files = new Set(this.#tests.map(({ location }) => location.file)).size
    console.log(` ${this.#tests.length - skipped.length - failed} pass\n ${skipped.length} skip\n ${failed} fail`)
    console.log(`Ran ${this.#tests.length} tests across ${files} files.`)
  }
}
