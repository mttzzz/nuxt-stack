const REGISTRY = Symbol.for('@mttzzz/nuxt-stack/dev-singletons')

/** Один экземпляр на процесс при горячей перезагрузке dev: новая копия модуля берёт уже открытый пул, а не открывает второй
 *  рядом со старым. В проде модуль загружается однажды, и реестр не нужен. */
export function devSingleton<T>(key: string, create: () => T): T {
  if (process.env.NODE_ENV === 'production') return create()
  const holder: typeof globalThis & { [REGISTRY]?: Map<string, unknown> } = globalThis
  const registry = (holder[REGISTRY] ??= new Map<string, unknown>())
  if (!registry.has(key)) registry.set(key, create())
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- под ключом лежит то, что вернул его create */
  return registry.get(key) as T
}
