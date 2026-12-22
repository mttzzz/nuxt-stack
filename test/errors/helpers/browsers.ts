import { existsSync, mkdirSync, readdirSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { type Browser, chromium, webkit } from 'playwright-core'

/* TLS у WebKit живёт в модуле GIO, а модули прокси из той же папки его роняют: модуль TLS идёт в свою папку. Без него `https`
   не открывается. */
function tlsModules(libs: string): string | undefined {
  const module = join(libs, 'usr/lib/x86_64-linux-gnu/gio/modules/libgiognutls.so')
  if (!existsSync(module)) return undefined
  const directory = join(tmpdir(), 'nuxt-stack-webkit-gio')
  mkdirSync(directory, { recursive: true })
  const link = join(directory, 'libgiognutls.so')
  /* Файлы тестов идут параллельно и делят эту папку. */
  if (!existsSync(link)) {
    try {
      symlinkSync(module, link)
    } catch (error) {
      if (!existsSync(link)) throw error
    }
  }
  return directory
}

/* WebKit своей сборки Playwright, а если её нет — той, что лежит в `PLAYWRIGHT_BROWSERS_PATH` (с системными библиотеками рядом, в
   `webkit-libs/root`, когда образ их не поставил). */
async function launchWebKit(): Promise<Browser | undefined> {
  try {
    return await webkit.launch()
  } catch {
    const root = process.env.PLAYWRIGHT_BROWSERS_PATH
    if (!root || !existsSync(root)) return undefined
    const build = readdirSync(root)
      .filter((name) => name.startsWith('webkit-') && name !== 'webkit-libs')
      .toSorted()
      .at(-1)
    if (!build) return undefined
    const env: Record<string, string> = {}
    for (const [name, value] of Object.entries(process.env)) {
      if (value !== undefined) env[name] = value
    }
    const libs = join(root, 'webkit-libs/root')
    if (existsSync(libs)) {
      env.PW_EXTRA_LIBS = [join(libs, 'usr/lib/x86_64-linux-gnu'), join(libs, 'lib/x86_64-linux-gnu')].join(':')
      env['__EGL_VENDOR_LIBRARY_DIRS'] = join(libs, 'usr/share/glvnd/egl_vendor.d')
      const modules = tlsModules(libs)
      if (modules) env.GIO_MODULE_DIR = modules
    }
    return webkit.launch({ executablePath: join(root, build, 'pw_run.sh'), env })
  }
}

/** Движки, в которых идут проверки. WebKit там, где он поставлен. */
export const engines: { name: 'chromium' | 'webkit'; launch: () => Promise<Browser> }[] = [
  { name: 'chromium', launch: () => chromium.launch() },
]

const probe = await launchWebKit().catch(() => undefined)
if (!probe && process.env.CI) throw new Error('WebKit не запустился: в CI проверки обязаны пройти и в нём')
if (probe) {
  await probe.close()
  engines.push({ name: 'webkit', launch: async () => (await launchWebKit())! })
} else {
  process.stderr.write('WebKit не установлен: его формы сбоев проверяются только построенными ошибками\n')
}
