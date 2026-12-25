import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { identify } from '../../src/test/stack/processes.ts'
import { exclusively, register } from '../../src/test/stack/runs.ts'
import { startProgram } from './helpers/process.ts'
import { gone, isUp, until, useStands } from './helpers/stands.ts'

/* The stand lock and the run records: races that an ordinary run cannot catch. */

const { createProject, startRun } = useStands('lock')

const RUNS = join(import.meta.dirname, '../../src/test/stack/runs.ts')
const NODE = Bun.which('node')
const HOLD = `import { exclusively } from '${RUNS}'
await exclusively(process.cwd(), () => new Promise(() => { console.log('замок взят'); setInterval(() => {}, 1_000) }))`

describe('замок', () => {
  async function outliveOwner(command: string): Promise<void> {
    const { root, write } = await createProject()
    write('hold.ts', HOLD)
    const owner = startProgram(root, command, ['hold.ts'])
    await owner.printed('замок взят')

    let isMine = false
    const waiting = exclusively(root, async () => {
      isMine = true
    })
    /* A lock that does not hold would have been acquired within this time. */
    await delay(400)
    expect(isMine).toBe(false)

    owner.kill('SIGKILL')
    await waiting
  }

  it('взят другим процессом — ждём, а владельца убили — свободен', () => outliveOwner(process.execPath))

  it.skipIf(NODE === null)('то же, когда его держит Node', () => outliveOwner(NODE!))

  it('пока он у другого, прогон стенд не поднимает', async () => {
    const project = await createProject()
    const run = await exclusively(project.root, async () => {
      const waiting = startRun(project, 'один')
      await waiting.printed('• стенд занят другим процессом — жду')
      expect(project.count('builds')).toBe(0)
      return { waiting }
    })
    expect(await run.waiting.finish()).toBe(0)
  })

  it('прогон, который ждёт конца соседа, его не держит: замок попросит ещё воркер того самого соседа', async () => {
    const project = await createProject()
    const neighbour = startRun(project, 'сосед')
    await neighbour.started()
    project.write('server/api/items.get.ts', 'export default () => [1]\n')
    await startRun(project, 'новый').printed('жду его конца')

    let isFree = false
    void exclusively(project.root, async () => {
      isFree = true
    })
    await until('замок свободен', () => isFree, 2_000)
  })

  it('у каждого чекаута свой', async () => {
    const [own, other] = [await createProject(), await createProject()]
    await exclusively(own.root, async () => {
      await exclusively(other.root, async () => {})
    })
  })
})

describe('стенд гаснет', () => {
  it('только под замком, и прогон, принявший стенд в последний миг, его удерживает', async () => {
    const project = await createProject('', { lingerMs: 300 })
    const run = startRun(project, 'один')
    await run.started()

    const late = identify(process.pid)!
    await exclusively(project.root, async () => {
      expect(await run.finish()).toBe(0)
      /* The holder has already decided to shut down and is waiting for the lock. */
      await delay(1_200)
      expect(await isUp(project)).toBe(true)
      register(project.root, late, 'held')
    })
    await delay(1_200)
    expect(await isUp(project)).toBe(true)
  })

  it.each([
    /* The process is alive, but it was not born when the run was. */
    ['чужой процесс с pid прогона', `${process.pid}-1`],
    ['процесс 1, который переживёт всех', `1-${readFileSync('/proc/1/stat', 'utf8').split(') ')[1]?.split(' ')[19]}`],
  ])('%s стенд не держит', async (_name, record) => {
    const project = await createProject('', { lingerMs: 300 })
    const run = startRun(project, 'один')
    await run.started()
    register(project.root, record, 'held')
    expect(await run.finish()).toBe(0)
    await gone(project)
  })
})
