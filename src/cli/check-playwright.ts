/* ADD-ON TO THE PLAYWRIGHT REPORT: `nuxt-stack check` plugs it in through `PW_TEST_REPORTER`, the project's
   own report stays in place. The summary is in the form of `bun test` lines, so that all suites read the same,
   and includes skip reasons: Playwright itself does not print them. */
import { relative } from 'node:path'

import type { Suite, TestCase } from '@playwright/test/reporter'

const nameOf = (test: TestCase): string => test.titlePath().slice(3).join(' > ')

export default class CheckReporter {
  #tests: TestCase[] = []
  #errors = 0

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

  /** What failed outside the tests: a config, a global setup or teardown. */
  onError(): void {
    this.#errors += 1
  }

  onEnd(): void {
    const skipped = this.#tests.filter((test) => test.outcome() === 'skipped')
    const failed = this.#tests.filter((test) => test.outcome() === 'unexpected')
    for (const test of failed) console.log(`${relative('', test.location.file)}:\n(fail) ${nameOf(test)}`)
    for (const test of skipped) {
      const reason = test.annotations.find(({ type }) => type === 'skip' || type === 'fixme')?.description
      const words = reason === undefined ? '' : `: ${reason}`
      console.log(`${relative('', test.location.file)}:\n(skip) ${nameOf(test)}${words}`)
    }
    /* Playwright stopped before them (`maxFailures`, a failed setup project). The rest of a serial file is not counted:
       it goes with its own failed test. */
    const broken = new Set(failed.map(({ location }) => location.file))
    const left = skipped.filter((test) => test.expectedStatus !== 'skipped' && !broken.has(test.location.file)).length
    const files = new Set(this.#tests.map(({ location }) => location.file)).size
    console.log(` ${this.#tests.length - skipped.length - failed.length} pass\n ${skipped.length} skip`)
    console.log(` ${failed.length} fail`)
    if (this.#errors > 0) console.log(` ${this.#errors} errors`)
    if (left > 0) console.log(` ${left} not run`)
    console.log(`Ran ${this.#tests.length} tests across ${files} files.`)
  }
}
