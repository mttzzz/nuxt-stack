/* STYLES OF THE PACKAGE'S COMPONENTS: they are written in plain Tailwind and Nuxt UI classes. A project's Tailwind does not read `node_modules`,
   and `componentDetection` keeps the themes of only the Nuxt UI components the project names: those only the package uses would be unstyled. */

import { readFile } from 'node:fs/promises'

import { createResolver, resolveFiles } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { isFields } from '../errors/fields.ts'

const SOURCES = createResolver(import.meta.url).resolve('..')

/** Everything the package takes from Nuxt UI: `Button`, `Table`. Which of its screens a project needs cannot be told from foreign code. */
async function usedComponents(): Promise<string[]> {
  const files = await resolveFiles(SOURCES, '**/*.{vue,ts}')
  const texts = await Promise.all(files.map((file) => readFile(file, 'utf8')))
  const imports = texts
    .join('\n')
    .matchAll(/import (?<names>[^'"]+) from '(?:#components|@nuxt\/ui\/components\/.+)'/gu)
  const names = [...imports].flatMap(({ groups }) => groups!.names!.match(/(?<=\bU)[A-Z]\w+/gu) ?? [])
  return [...new Set(names)]
}

export function setupPackageClasses(nuxt: Nuxt): void {
  nuxt.hook('modules:done', async () => {
    const template = nuxt.options.build.templates.find(({ filename }) => filename === 'ui.css')
    const { getContents } = template ?? {}
    if (template === undefined || getContents === undefined) {
      throw new Error(
        '[nuxt-stack] Nuxt UI has no `ui.css` template: the classes of the package components have nowhere to go',
      )
    }
    /* `.vue` only: in the words of `.ts` files Tailwind would find hundreds of extra classes. */
    template.getContents = async (data) =>
      `@source ${JSON.stringify(`${SOURCES}/**/*.vue`)};\n${await getContents(data)}`

    const options: unknown = Reflect.get(nuxt.options, 'ui')
    const experimental = isFields(options) && isFields(options.experimental) ? options.experimental : {}
    const named: unknown = experimental.componentDetection
    if (named) experimental.componentDetection = [...(Array.isArray(named) ? named : []), ...(await usedComponents())]
  })
}
