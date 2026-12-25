import { definePlacesGuard } from './guard.ts'
import { place, screenTags } from './template.ts'

/* Nuxt UI components where `title` is a heading. Every other one hands the attribute over to its element. */
const HEADED = new Set([
  'UAlert',
  'UAuthForm',
  'UBanner',
  'UBlogPost',
  'UCard',
  'UChangelogVersion',
  'UContentSearch',
  'UContentToc',
  'UDashboardNavbar',
  'UDashboardSearch',
  'UDrawer',
  'UEmpty',
  'UHeader',
  'UModal',
  'UPageCTA',
  'UPageCard',
  'UPageFeature',
  'UPageHeader',
  'UPageHero',
  'UPageLinks',
  'UPageLogos',
  'UPageSection',
  'UPricingPlan',
  'USidebar',
  'USlideover',
  'UToast',
])

/* For a frame `title` is the only name a screen reader knows. */
const isTooltip = (name: string): boolean =>
  /^[a-z]/u.test(name) ? name !== 'iframe' : name === 'NuxtLink' || (/^U[A-Z]/u.test(name) && !HEADED.has(name))

/**
 * The browser's own tooltip, `title`: it comes late, looks foreign, ignores the dark theme, and neither a keyboard nor a finger can call it. What a component
 * of the project does with its `title` is not looked into.
 */
export const browserTooltipsGuard = definePlacesGuard(
  'Browser tooltips',
  'every tooltip is `UTooltip`, not `title`',
  (project) =>
    screenTags(project)
      .filter(({ name, props }) => props.has('title') && isTooltip(name))
      .map(
        (tag) => `${place(tag)}: <${tag.name}> title — UTooltip around it, and aria-label if there are no words inside`,
      ),
)
