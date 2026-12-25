/* СТИЛИ КОМПОНЕНТОВ ПАКЕТА: их пишут обычными классами Tailwind и Nuxt UI. Сам Tailwind проекта `node_modules` не читает, а
   `componentDetection` оставляет темы только тех компонентов Nuxt UI, что названы в проекте: взятые пакетом остались бы без вида. */

import { readFile } from 'node:fs/promises'

import { createResolver, resolveFiles } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'

import { isFields } from '../errors/fields.ts'

const SOURCES = createResolver(import.meta.url).resolve('..')

/** Всё, что пакет берёт из Nuxt UI: `Button`, `Table`. Какие из его экранов нужны проекту, по чужому коду точно не узнать. */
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
      throw new Error('[nuxt-stack] у Nuxt UI нет шаблона `ui.css`: классы компонентов пакета некуда добавить')
    }
    /* Только `.vue`: в словах из `.ts` Tailwind нашёл бы сотни лишних классов. */
    template.getContents = async (data) =>
      `@source ${JSON.stringify(`${SOURCES}/**/*.vue`)};\n${await getContents(data)}`

    const options: unknown = Reflect.get(nuxt.options, 'ui')
    const experimental = isFields(options) && isFields(options.experimental) ? options.experimental : {}
    const named: unknown = experimental.componentDetection
    if (named) experimental.componentDetection = [...(Array.isArray(named) ? named : []), ...(await usedComponents())]
  })
}
