/* ДОБАВКА К ОТЧЁТУ PLAYWRIGHT: `nuxt-stack check` подключает её через `PW_TEST_REPORTER`, отчёт проекта остаётся на месте. Итог — строками
   `bun test`, чтобы все наборы читались одинаково, и с причинами пропусков: сам Playwright их не печатает. */
import { relative } from 'node:path'

import type { Suite, TestCase } from '@playwright/test/reporter'

export default class CheckReporter {
  #tests: TestCase[] = []

  /** С этим ответом Playwright зовёт `onConfigure` — до загрузки тестов. */
  version(): string {
    return 'v2'
  }

  /** Как `CI=1` у `bun test`: забытый `.only` — ошибка. Переменной для этого у Playwright нет, а флаг в скрипт проекта не дописать. */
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
