import { defineGuard } from './guard.ts'
import { closing, findCalls, valueEnd } from './source.ts'

/**
 * С заданным `logger.level` Better Auth печатает каждый отказ («Этой почты нет в портале») ещё и своим журналом, мимо `logger.log`: опечатка в
 * адресе приходит ошибкой в Sentry. Уровень по умолчанию — тот же `warn`.
 */
export const authLogGuard = defineGuard('Журнал входа', (project) => ({
  'у betterAuth не задан logger.level'() {
    return project.files('server/**/*.ts').flatMap((file) => {
      const source = project.source(file)
      return findCalls(source, /\bbetterAuth\(/gu).flatMap(({ line, open, close }) => {
        const logger = /\blogger\s*:\s*\{/u.exec(source.bare.slice(open, close))
        if (logger === null) return []
        const start = open + logger.index + logger[0].length - 1
        const end = closing(source.bare, start)
        for (let at = start + 1; at < end; at = valueEnd(source.bare, at) + 1) {
          if (/^\s*level\s*:/u.test(source.bare.slice(at, end))) {
            return [`${file}:${line}: logger.level у betterAuth — уберите: отказ входа станет ошибкой в Sentry`]
          }
        }
        return []
      })
    })
  },
}))
