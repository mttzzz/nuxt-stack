import { createRequire } from 'node:module'

/** Видна ли пакету необязательная зависимость проекта. */
export function isInstalled(name: string): boolean {
  try {
    createRequire(import.meta.url).resolve(name)
    return true
  } catch {
    return false
  }
}
