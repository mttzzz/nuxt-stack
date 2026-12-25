/* SELF-TEST BEFORE INSPECTION: a silent rule looks like a clean portal. Breakages are inserted into live pages; each must be seen. */
import type { Address } from './addresses.ts'
import type { Finding } from './browser/api.ts'
import { until } from './wait.ts'
import type { InspectWindow } from './window.ts'

const idOf = ({ rule, kind, where }: Finding): string => `${rule} | ${kind} | ${where}`

/** Rules that did not see their own planted breakage on the open page. */
async function blindRules(window: InspectWindow): Promise<string[]> {
  const usual = new Set([...(await window.call('measure', 'open')), ...(await window.axe())].map(idOf))
  const blind: string[] = []
  for (const rule of await window.call('plants')) {
    await window.call('plant', rule)
    const isNew = (finding: Finding): boolean => finding.rule === rule && !usual.has(idOf(finding))
    /* axe is slow, so we call it only if our own rules did not name the breakage. An image needs a moment to fail to load. */
    const isSeen = async (): Promise<boolean> =>
      (await window.call('measure', 'open')).some(isNew) || (await window.axe()).some(isNew)
    if (!(await until(isSeen, 1_000))) blind.push(rule)
    await window.call('unplant')
  }
  return blind
}

/** Plants breakages in two pages from `addresses`; returns their paths. A rule that led off the page or went blind is an error. */
export async function checkRules(
  addresses: readonly Address[],
  open: (path: string) => Promise<InspectWindow | undefined>,
): Promise<string[]> {
  const checked: string[] = []
  for (const { path } of addresses) {
    if (checked.length === 2) break
    const window = await open(path)
    if (window === undefined) continue
    const blind = await blindRules(window)
    await window.close()
    if (blind.length > 0) {
      throw new Error(`самопроверка: на ${path} правила не увидели вставленной поломки: ${blind.join(', ')}`)
    }
    checked.push(path)
  }
  if (checked.length === 0) throw new Error('самопроверка: ни одна страница не осталась открытой — проверьте signIn')
  return checked
}
