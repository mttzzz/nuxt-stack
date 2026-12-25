/* ДОБАВКА К ОТЧЁТУ PLAYWRIGHT: `nuxt-stack check` подключает её через `PW_TEST_REPORTER`, отчёт проекта остаётся на месте. Итог — строками
   `bun test`, чтобы все наборы читались одинаково, и с причинами пропусков: сам Playwright их не печатает. */
import { relative } from 'node:path'

/* Проект без Playwright этот файл не грузит, но типы проверяет. */
// @ts-ignore: модуля нет только у такого проекта
import type * as playwright from '@playwright/test/reporter'

export default class CheckReporter {
  #tests: playwright.TestCase[] = []

  /** С этим ответом Playwright зовёт `onConfigure` — до загрузки тестов. */
  version(): string {
    return 'v2'
  }

  /** Как `CI=1` у `bun test`: забытый `.only` — ошибка. Переменной для этого у Playwright нет, а флаг в скрипт проекта не дописать. */
  onConfigure(config: { forbidOnly: boolean }): void {
    config.forbidOnly = true
  }

  /** Иначе Playwright решил бы, что печатать уже есть кому, и промолчал бы сам. */
  printsToStdio(): boolean {
    return false
  }

  onBegin(suite: playwright.Suite): void {
    this.#tests = suite.allTests()
  }

  onEnd(): void {
    const skipped = this.#tests.filter((test: playwright.TestCase) => test.outcome() === 'skipped')
    const failed = this.#tests.filter((test: playwright.TestCase) => test.outcome() === 'unexpected')
    for (const test of skipped) {
      const reason = test.annotations.find(({ type }: { type: string }) => type === 'skip' || type === 'fixme')
      const name = test.titlePath().slice(3).join(' > ')
      console.log(
        `${relative('', test.location.file)}:\n(skip) ${[name, reason?.description].filter(Boolean).join(': ')}`,
      )
    }
    const files = new Set(this.#tests.map((test: playwright.TestCase) => test.location.file))
    console.log(
      [
        ` ${this.#tests.length - skipped.length - failed.length} pass`,
        ` ${skipped.length} skip`,
        ` ${failed.length} fail`,
        `Ran ${this.#tests.length} tests across ${files.size} files.`,
      ].join('\n'),
    )
  }
}
