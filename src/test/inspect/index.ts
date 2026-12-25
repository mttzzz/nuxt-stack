/* Page inspection: the project description is `test/pages.ts`, the launch is `nuxt-stack inspect`. */
import type { PagesOptions } from './walk.ts'

export type { PagesOptions } from './walk.ts'

/** Description of the project's pages for `nuxt-stack inspect`; it is the default export of `test/pages.ts`. */
export const definePages = <Who>(options: PagesOptions<Who>): PagesOptions<Who> => options
