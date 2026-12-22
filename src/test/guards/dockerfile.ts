export interface Stage {
  /** Имя из `AS`; у безымянной стадии — пусто. */
  name: string
  /** Образ из FROM: внешний или имя одной из прежних стадий. */
  image: string
  /** Инструкции после FROM: склеенные, без комментариев, с одиночными пробелами. */
  instructions: string[]
}

function instructionsOf(dockerfile: string): string[] {
  const lines = dockerfile.split('\n').filter((line) => !line.trimStart().startsWith('#'))
  return lines
    .join('\n')
    .replaceAll(/\\\n/gu, ' ')
    .split('\n')
    .map((instruction) => instruction.replaceAll(/\s+/gu, ' ').trim())
    .filter((instruction) => instruction !== '')
}

export function parseStages(dockerfile: string): Stage[] {
  const stages: Stage[] = []
  for (const instruction of instructionsOf(dockerfile)) {
    const from = /^FROM (?:--\S+ )*(?<image>\S+)(?: AS (?<name>\S+))?$/iu.exec(instruction)?.groups
    if (from?.image === undefined) stages.at(-1)?.instructions.push(instruction)
    else stages.push({ name: from.name ?? '', image: from.image, instructions: [] })
  }
  return stages
}

/** Стадия и те, от которых она построена; последней идёт та, что взяла внешний образ. */
export function lineage(stages: readonly Stage[], stage: Stage): Stage[] {
  const chain = [stage]
  for (const earlier of stages.slice(0, stages.indexOf(stage)).toReversed()) {
    if (earlier.name !== '' && earlier.name === chain.at(-1)?.image) chain.push(earlier)
  }
  return chain
}

/** Пакеты, которые `apk add` ставит в стадию и её предков. */
export function apkPackages(stages: readonly Stage[], stage: Stage): string[] {
  const packages = lineage(stages, stage)
    .flatMap(({ instructions }) => instructions)
    .flatMap((instruction) => /\bapk add (?<list>[^&|;]+)/u.exec(instruction)?.groups?.list?.split(' ') ?? [])
    .filter((name) => name !== '' && !name.startsWith('-'))
  return [...new Set(packages)].toSorted()
}

export interface Copy {
  from: string | undefined
  chown: string | undefined
  sources: string[]
  target: string
}

export function copies(stage: Stage): Copy[] {
  return stage.instructions.flatMap((instruction) => {
    const args = /^(?:COPY|ADD) (?<args>.+)$/iu.exec(instruction)?.groups?.args
    if (args === undefined) return []
    const words = args.split(' ')
    const flag = (name: string): string | undefined =>
      words.find((word) => word.startsWith(`--${name}=`))?.slice(name.length + 3)
    const paths = words.filter((word) => !word.startsWith('--'))
    return [
      {
        from: flag('from'),
        chown: flag('chown'),
        sources: paths.slice(0, -1).map((path) => path.replace(/^\.\//u, '').replace(/\/$/u, '')),
        target: paths.at(-1) ?? '',
      },
    ]
  })
}
