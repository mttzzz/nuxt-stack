/* Осмотр страниц: описание проекта — `test/pages.ts`, запуск — `nuxt-stack inspect`. */
import type { PagesOptions } from './walk.ts'

export type { PagesOptions } from './walk.ts'

/** Описание страниц проекта для `nuxt-stack inspect`; у `test/pages.ts` это default-экспорт. */
export const definePages = <Who>(options: PagesOptions<Who>): PagesOptions<Who> => options
