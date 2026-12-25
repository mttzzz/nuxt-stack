import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'

const LAYERS = 3
const root = mkdtempSync(join(tmpdir(), 'split-output-'))
const source = join(root, 'output')
const target = join(root, 'bins')

/** Directory tree: path → file content, link target or a directory mark. */
function treeOf(directory: string): Map<string, string> {
  return new Map(
    readdirSync(directory, { recursive: true, withFileTypes: true }).map((entry) => {
      const path = join(entry.parentPath, entry.name)
      const content = entry.isDirectory()
        ? 'каталог'
        : entry.isSymbolicLink()
          ? `ссылка на ${readlinkSync(path)}`
          : readFileSync(path, 'utf8')
      return [relative(directory, path), content]
    }),
  )
}

const countFiles = (directory: string): number =>
  Array.from(treeOf(directory).values()).filter((content) => content !== 'каталог').length

/* As in the Dockerfile stage: there is neither the package nor node_modules next to the script. */
function split(...args: string[]) {
  copyFileSync(join(import.meta.dirname, '../../src/cli/split-output.ts'), join(root, 'split-output.ts'))
  return spawnSync(process.execPath, ['--no-install', 'split-output.ts', ...args], { cwd: root, encoding: 'utf8' })
}

beforeAll(() => {
  mkdirSync(join(source, 'server/node_modules/empty'), { recursive: true })
  mkdirSync(join(source, 'public/_nuxt'), { recursive: true })
  for (let index = 1; index <= 20; index += 1) {
    writeFileSync(
      join(source, index % 2 ? 'server' : 'public/_nuxt', `${index}.js`),
      String(index % 10).repeat(index * 100),
    )
  }
  symlinkSync('./1.js', join(source, 'server/link.js'))
  const { status, stderr } = split(source, target, String(LAYERS))
  if (status !== 0) throw new Error(stderr)
})
afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

const layers = (): string[] => Array.from({ length: LAYERS }, (_, index) => join(target, `b${index}`))

describe('split-output', () => {
  it('слои вместе дают исходное дерево, с пустыми каталогами и ссылками', () => {
    const merged = new Map(layers().flatMap((layer) => Array.from(treeOf(layer))))
    expect(merged).toEqual(treeOf(source))
  })

  it('каждый файл — ровно в одном слое', () => {
    const placed = layers().map(countFiles)
    expect(placed.reduce((total, count) => total + count, 0)).toBe(countFiles(source))
  })

  it('слои близки по размеру: разница не больше самого большого файла', () => {
    const sizes = layers().map((layer) =>
      readdirSync(layer, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .reduce((total, { parentPath, name }) => total + statSync(join(parentPath, name)).size, 0),
    )
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(2_000)
  })

  it('файлов меньше, чем слоёв, — пустые слои всё равно есть: COPY без каталога уронил бы сборку образа', () => {
    const small = join(root, 'small')
    mkdirSync(small)
    writeFileSync(join(small, 'index.mjs'), '')
    expect(split(small, join(root, 'small-bins'), '4').status).toBe(0)
    expect(existsSync(join(root, 'small-bins/b3'))).toBe(true)
  })

  it('без каталогов — отказ, а не пустые слои', () => {
    expect(split(source).status).not.toBe(0)
  })
})
