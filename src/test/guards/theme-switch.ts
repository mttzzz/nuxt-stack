import { definePlacesGuard } from './guard.ts'
import { lineOf } from './source.ts'
import { place, screenTags, type Tag, tagsOf } from './template.ts'

const SWITCHES = new Set(['UColorModeButton', 'UColorModeSelect', 'UColorModeSwitch'])
/* Their palette offers the theme unless told not to. */
const PALETTES = new Set(['UContentSearch', 'UDashboardSearch'])
const OWN = '@mttzzz/nuxt-stack/sidebar/top or /sidebar/theme-button'

const BOUND = /\b(?:const|let|var)\s+(?<name>[\w$]+)\s*=\s*useColorMode\(\)/gu

function control(tag: Tag): string[] {
  if (SWITCHES.has(tag.name)) return [`${place(tag)}: <${tag.name}> — the theme is switched by ${OWN}`]
  if (PALETTES.has(tag.name) && tag.props.get('color-mode') !== 'false')
    return [`${place(tag)}: <${tag.name}> offers the theme too — :color-mode="false"`]
  return []
}

/**
 * The theme is chosen in one place, the package's button: a second switch of the project, a control of Nuxt UI or an assignment to
 * `preference` of the colour mode, is a finding. Reading the theme is not.
 */
export const themeSwitchGuard = definePlacesGuard('Theme switch', 'the theme is switched in one place', (project) => {
  /* Without Nuxt UI there is no button of the package to switch to. */
  if (!('@nuxt/ui' in project.dependencies())) return []
  const writes = project.files('{app,layers}/**/*.{vue,ts}').flatMap((file) => {
    const { bare } = project.source(file)
    /* Nuxt's own names, and whatever the file took from `useColorMode()`. */
    const names = ['colorMode', '$colorMode', ...Array.from(bare.matchAll(BOUND), ({ groups }) => groups!.name!)]
    const preference = `(?:useColorMode\\(\\)|(?<![\\w$])(?:${names.map((name) => RegExp.escape(name)).join('|')}))\\??\\.preference`
    const assigned = new RegExp(`${preference}\\s*(?:\\?\\?|\\|\\||&&)?=(?!=)`, 'gu')
    const bound = new RegExp(`${preference}\\s*$`, 'u')
    const lines = Array.from(bare.matchAll(assigned), ({ index }) => lineOf(bare, index))
    if (file.endsWith('.vue')) {
      for (const { line, props, events } of tagsOf(project, file)) {
        const handlers = [...events.values()].map(({ code }) => code)
        const isWritten = [...props].some(([name, code]) =>
          name.startsWith('v-model') ? bound.test(code) : code.search(assigned) !== -1,
        )
        if (isWritten || handlers.some((code) => code.search(assigned) !== -1)) lines.push(line)
      }
    }
    return [...new Set(lines)].map((line) => `${file}:${line}: sets the theme — the theme is switched by ${OWN}`)
  })
  return [...screenTags(project).flatMap(control), ...writes]
})
