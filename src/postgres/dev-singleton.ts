const REGISTRY = Symbol.for('@mttzzz/nuxt-stack/dev-singletons')

/** One instance per process across dev hot reload: a new copy of the module gets the already open pool instead
 *  of opening a second one next to the old. In production the module loads once, and no registry is needed. */
export function devSingleton<T>(key: string, create: () => T): T {
  if (process.env.NODE_ENV === 'production') return create()
  const holder: typeof globalThis & { [REGISTRY]?: Map<string, unknown> } = globalThis
  const registry = (holder[REGISTRY] ??= new Map<string, unknown>())
  if (!registry.has(key)) registry.set(key, create())
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the key holds what its create returned */
  return registry.get(key) as T
}
