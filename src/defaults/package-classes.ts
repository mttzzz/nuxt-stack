/* STYLES OF THE PACKAGE COMPONENTS: they are written with ordinary Tailwind and Nuxt UI classes. The project's Tailwind
   itself does not read `node_modules`, and `componentDetection` keeps themes only for the Nuxt UI components named in
   the project: those used by the package would be left unstyled. */

import { readFile } from 'node:fs/promises'

import { createResolver, resolveFiles } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { isFields } from '../errors/fields.ts'

const HERE = createResolver(import.meta.url)
const SOURCES = HERE.resolve('..')

/* `/sidebar/person` draws it, whatever the project has switched on. */
const PICTURE = createResolver(SOURCES).resolve('avatars/person.vue')

/** The files of the parts the project has not switched on. */
async function unusedFiles(without: string[]): Promise<Set<string>> {
  if (without.length === 0) return new Set()
  const files = await resolveFiles(
    SOURCES,
    without.map((part) => `${part}/**/*.{vue,ts}`),
  )
  return new Set(files.filter((file) => file !== PICTURE))
}

/** Everything the package uses from Nuxt UI: `Button`, `Table`.
 * Which of the package's screens a project needs cannot be told exactly from someone else's code. */
async function usedComponents(unused: ReadonlySet<string>): Promise<string[]> {
  const files = (await resolveFiles(SOURCES, ['**/*.{vue,ts}'])).filter((file) => !unused.has(file))
  const texts = await Promise.all(files.map((file) => readFile(file, 'utf8')))
  const imports = texts
    .join('\n')
    .matchAll(/import (?<names>[^'"]+) from '(?:#components|@nuxt\/ui\/components\/.+)'/gu)
  const names = [...imports].flatMap(({ groups }) => groups!.names!.match(/(?<=\bU)[A-Z]\w+/gu) ?? [])
  return [...new Set(names)]
}

/** `without`: folders of the parts the project has not switched on, whose classes would weigh on its every page. */
export function setupPackageClasses(nuxt: Nuxt, without: string[]): void {
  nuxt.hook('modules:done', async () => {
    const template = nuxt.options.build.templates.find(({ filename }) => filename === 'ui.css')
    const { getContents } = template ?? {}
    if (template === undefined || getContents === undefined) {
      throw new Error(
        '[nuxt-stack] Nuxt UI has no `ui.css` template: the classes of the package components have nowhere to go',
      )
    }
    const unused = await unusedFiles(without)
    /* An import comes before everything else.
       Only `.vue`: in words from `.ts` Tailwind would find hundreds of extra classes. */
    const sources = [
      `@import ${JSON.stringify(HERE.resolve('./runtime/screens.css'))};`,
      `@source ${JSON.stringify(`${SOURCES}/**/*.vue`)};`,
      ...Array.from(unused, (file) => `@source not ${JSON.stringify(file)};`),
    ]
    template.getContents = async (data) => `${sources.join('\n')}\n${await getContents(data)}`

    const options: unknown = Reflect.get(nuxt.options, 'ui')
    const experimental = isFields(options) && isFields(options.experimental) ? options.experimental : {}
    const named: unknown = experimental.componentDetection
    if (named)
      experimental.componentDetection = [...(Array.isArray(named) ? named : []), ...(await usedComponents(unused))]
  })
}
