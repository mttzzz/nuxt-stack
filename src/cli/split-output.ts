/* SPLITTING `.output` INTO SEVERAL IMAGE LAYERS. A layer goes to the registry over one connection, and connection speed is a lottery:
   a monolithic layer of hundreds of megabytes sometimes takes minutes. Several layers upload in parallel, and the worst case gets shorter.
   The file is self-contained (only `node:`): the Dockerfile copies it into a stage that has no `node_modules`. */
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
    copyFileSync(source, target) /* different filesystem: a hard link is impossible */
  }
}

/** Splits the tree into directories `b0…b<count-1>`: together they make up the source tree, each file is in exactly one. */
export function splitOutput(source: string, target: string, count = DEFAULT_LAYERS): Layer[] {
  const layers: Layer[] = Array.from({ length: count }, () => ({ size: 0, files: [] }))
  const entries = readdirSync(source, { recursive: true, withFileTypes: true }).map((entry) => {
    const path = join(entry.parentPath, entry.name)
    return { entry, path: relative(source, path), size: entry.isFile() ? statSync(path).size : 0 }
  })

  /* All directories go into the first layer: otherwise an empty directory would be lost. */
  mkdirSync(join(target, 'b0'), { recursive: true })
  for (const { entry, path } of entries) {
    if (entry.isDirectory()) mkdirSync(join(target, 'b0', path), { recursive: true })
  }

  /* Largest to smallest, each into the lightest layer. */
  const files = entries.filter(({ entry }) => !entry.isDirectory()).toSorted((a, b) => b.size - a.size)
  for (const { entry, path, size } of files) {
    const lightest = layers.reduce((least, layer) => (layer.size < least.size ? layer : least))
    place(join(source, path), join(target, `b${layers.indexOf(lightest)}`, path), entry.isSymbolicLink())
    lightest.size += size
    lightest.files.push(path)
  }
  /* COPY of a nonexistent directory would fail the image build if there are fewer files than layers. */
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
