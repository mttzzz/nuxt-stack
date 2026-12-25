/* Removes the oxlint-disable comments that `bun lint` reported as unused: `--fix` does not touch them.
   From the project root: `bun <path to this file>`. */
const WHOLE_LINE = /^\s*(?:\/\/ oxlint-disable|\/\*\s*oxlint-disable.*\*\/\s*$|<!--\s*oxlint-disable.*-->\s*$)/u
const TAIL = /\s*\/\/ oxlint-disable-line.*$/u
const UNUSED = /^(?<file>.+?):(?<row>\d+):\d+: Unused oxlint-disable directive \(no problems were reported\)/u

const lint = Bun.spawnSync([process.execPath, 'lint', '--no-script', '--type-aware', '-f', 'unix'])
const found = new Map<string, number[]>()
for (const line of lint.stdout.toString().split('\n')) {
  const { file, row } = UNUSED.exec(line)?.groups ?? {}
  if (file !== undefined) found.set(file, [...(found.get(file) ?? []), Number(row) - 1])
}

let removed = 0
const left: string[] = []
for (const [file, indexes] of found) {
  const lines = (await Bun.file(file).text()).split('\n')
  /* Bottom up: a removed line does not shift the remaining ones. */
  for (const index of indexes.toSorted((a, b) => b - a)) {
    const text = lines[index] ?? ''
    if (WHOLE_LINE.test(text)) lines.splice(index, 1)
    else if (TAIL.test(text)) lines[index] = text.replace(TAIL, '')
    else {
      left.push(`${file}:${String(index + 1)}: ${text.trim()}`)
      continue
    }
    removed += 1
  }
  await Bun.write(file, lines.join('\n'))
}

process.stdout.write([`убрано ${String(removed)}, руками ${String(left.length)}`, ...left, ''].join('\n'))
