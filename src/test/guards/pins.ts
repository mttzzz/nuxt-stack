import { DOCKERFILES, loadPins, pinLines, readPin, WORKFLOWS } from '../../cli/pins.ts'
import type { Checkout } from './checkout.ts'
import { parseStages } from './dockerfile.ts'
import { defineGuard, type Exceptions, staleExceptions } from './guard.ts'
import { lineOf } from './source.ts'

interface External {
  file: string
  line: number
  /** `redis`, `ARG TOOL_VERSION`, `actions/cache`. */
  name: string
}

const imageName = (reference: string): string => reference.replace(/@.*$/u, '').replace(/:[^/:]*$/u, '')

function scan(project: Checkout, files: string, pattern: RegExp, nameOf: (value: string) => string): External[] {
  return project.files(files).flatMap((file) => {
    const text = project.text(file)
    return Array.from(text.matchAll(pattern), (match) => ({
      file,
      line: lineOf(text, match.index),
      name: nameOf(match.groups?.value ?? ''),
    }))
  })
}

/** Всё, что проект берёт снаружи по записанной версии. */
function externalVersions(project: Checkout): External[] {
  const images = scan(project, DOCKERFILES, /^(?:FROM (?:--\S+ )*|COPY --from=)(?<value>\S+)/gmu, imageName).filter(
    ({ file, name }) => {
      const isStage = parseStages(project.text(file)).some((stage) => stage.name === name)
      return !isStage && name !== 'scratch' && !/^\d+$/u.test(name)
    },
  )
  return [
    ...images,
    ...scan(project, DOCKERFILES, /^ARG (?<value>\w*(?:VERSION|RELEASE|BUILD))=/gmu, (name) => `ARG ${name}`),
    /* `$…` подставляет сама дорожка. */
    ...scan(project, 'lanes/**/*.yaml', /^[ \t]+image: (?<value>[^\s$]\S*)$/gmu, imageName),
    ...scan(project, WORKFLOWS, /^[ \t]+(?<value>bun[_-]version):/gmu, (name) => name),
    /* Мажорная метка (`actions/checkout@v7`) обновляется сама, у локального шага версии нет. */
    ...scan(project, WORKFLOWS, /^[ \t]*(?:- )?uses: (?<value>(?!\.|docker:)[^\s@]+)@(?!v\d+\s)/gmu, (target) =>
      target.split('/', 2).join('/'),
    ),
  ]
}

/**
 * Версии, которых нет в package.json, стережёт `nuxt-stack deps-freshness`. Пин, который сменил форму или переехал, и новый образ без пина
 * делают проверку слепой: отставание она уже не увидит. `except` — имя образа, `ARG` или action и почему он без присмотра.
 */
export const pinnedVersionsGuard = defineGuard(
  'Закреплённые версии',
  (project, { except = {} }: { except?: Exceptions } = {}) => ({
    async 'каждый пин на месте, и все его строки сходятся'() {
      return (await loadPins(project.root)).flatMap((pin) => {
        try {
          readPin(project.root, pin)
          return []
        } catch (error) {
          return [error instanceof Error ? error.message : String(error)]
        }
      })
    },
    async 'каждая внешняя версия под присмотром пина'() {
      const pins = await loadPins(project.root)
      const watched = new Set(
        pins
          .flatMap(({ sites }) => sites)
          .flatMap((site) => pinLines(project.root, site))
          .map(({ file, line }) => `${file}:${line}`),
      )
      return externalVersions(project)
        .filter(({ file, line, name }) => !watched.has(`${file}:${line}`) && !(name in except))
        .map(({ file, line, name }) => `${file}:${line}: ${name} — заведите пин в scripts/deps-pins.ts`)
    },
    'исключения ещё нужны': () =>
      staleExceptions(
        except,
        externalVersions(project).map(({ name }) => name),
      ),
  }),
)
