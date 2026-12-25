import { defineGuard } from './guard.ts'
import { specifiersOf } from './source.ts'

const NOTICE = '@mttzzz/nuxt-stack/query/notice'
const NAVBAR = /<(?:UDashboardNavbar|u-dashboard-navbar)\b/u

/**
 * Без полоски сбой сервера выглядит как «ничего не найдено». Под `UDashboardNavbar` её ставит сам модуль, а каркас без этой шапки обязан
 * поставить свою.
 */
export const readNoticeGuard = defineGuard('Сбой чтения', (project) => ({
  'в каркасе есть полоска «Не удалось загрузить»'() {
    const files = project.files('app/**/*.{ts,vue}')
    if (!files.some((file) => /\bcreateQueryClient\(/u.test(project.source(file).bare))) return []
    const isPlaced = files.some(
      (file) => NAVBAR.test(project.text(file)) || specifiersOf(project.source(file)).includes(NOTICE),
    )
    return isPlaced ? [] : [`app/: нет ни <UDashboardNavbar>, ни полоски из ${NOTICE} — поставьте её под шапкой`]
  },
}))
