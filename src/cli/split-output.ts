/* РАСКЛАДКА `.output` НА НЕСКОЛЬКО СЛОЁВ ОБРАЗА. Слой едет в реестр одним соединением, и скорость соединения — лотерея: монолитный
   слой в сотни мегабайт порой едет минуты. Несколько слоёв заливаются параллельно, и худший случай становится короче.
   Файл самодостаточен (только `node:`): Dockerfile копирует его в стадию, где нет `node_modules`. */
import { copyFileSync, linkSync, mkdirSync, readdirSync, readlinkSync, statSync, symlinkSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'

const DEFAULT_LAYERS = 8

interface Layer {
  size: number
  files: string[]
}

function place(source: string, target: string, link: boolean): void {
  mkdirSync(dirname(target), { recursive: true })
  if (link) {
    symlinkSync(readlinkSync(source), target)
    return
  }
  try {
    linkSync(source, target)
  } catch {
    copyFileSync(source, target) /* другая файловая система: жёсткая ссылка невозможна */
  }
}

/** Раскладывает дерево в каталоги `b0…b<count-1>`: вместе они дают исходное дерево, каждый файл — ровно в одном. */
export function splitOutput(source: string, target: string, count = DEFAULT_LAYERS): Layer[] {
  const layers: Layer[] = Array.from({ length: count }, () => ({ size: 0, files: [] }))
  const entries = readdirSync(source, { recursive: true, withFileTypes: true }).map((entry) => {
    const path = join(entry.parentPath, entry.name)
    return { entry, path: relative(source, path), size: entry.isFile() ? statSync(path).size : 0 }
  })

  /* Каталоги целиком — в первый слой: пустой каталог иначе потерялся бы. */
  mkdirSync(join(target, 'b0'), { recursive: true })
  for (const { entry, path } of entries) {
    if (entry.isDirectory()) mkdirSync(join(target, 'b0', path), { recursive: true })
  }

  /* От больших к малым, каждый — в самый лёгкий слой. */
  const files = entries.filter(({ entry }) => !entry.isDirectory()).toSorted((a, b) => b.size - a.size)
  for (const { entry, path, size } of files) {
    const lightest = layers.reduce((least, layer) => (layer.size < least.size ? layer : least))
    place(join(source, path), join(target, `b${layers.indexOf(lightest)}`, path), entry.isSymbolicLink())
    lightest.size += size
    lightest.files.push(path)
  }
  /* COPY несуществующего каталога уронил бы сборку образа, если файлов меньше, чем слоёв. */
  for (const index of layers.keys()) mkdirSync(join(target, `b${index}`), { recursive: true })
  return layers
}

export function main(args: readonly string[]): void {
  const [source, target, count] = args
  if (!source || !target) throw new Error('split-output <каталог .output> <куда> [слоёв, по умолчанию 8]')
  for (const [index, layer] of splitOutput(source, target, Number(count ?? DEFAULT_LAYERS)).entries()) {
    console.log(`b${index}: ${(layer.size / 1e6).toFixed(1)} МБ, файлов ${layer.files.length}`)
  }
}

if (import.meta.main) main(process.argv.slice(2))
