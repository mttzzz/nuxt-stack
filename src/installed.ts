import { createRequire } from 'node:module'

/** Whether the package can see an optional dependency of the project. */
export function isInstalled(name: string): boolean {
  try {
    createRequire(import.meta.url).resolve(name)
    return true
  } catch {
    return false
  }
}
