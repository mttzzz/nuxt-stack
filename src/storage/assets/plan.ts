/** Префиксы, чьи адреса Nuxt переписывает на `cdnURL`: чанки сборки и шрифты. */
export const ASSETS_PREFIXES = ['_nuxt/', '_fonts/'] as const

export interface PlannedAsset {
  key: string
  contentType: string
  cacheControl: string
}

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  js: 'text/javascript',
  mjs: 'text/javascript',
  css: 'text/css',
  json: 'application/json',
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  ico: 'image/x-icon',
  txt: 'text/plain',
  html: 'text/html',
  wasm: 'application/wasm',
}

/** Чем отдаётся файл сборки; `path` — относительно публичного каталога, он же ключ объекта. */
export function planAssetUpload(path: string): PlannedAsset {
  const extension = /\.(?<name>[^./]+)$/u.exec(path)?.groups?.name?.toLowerCase() ?? ''
  return {
    key: path,
    contentType: CONTENT_TYPES[extension] ?? 'application/octet-stream',
    /* Манифест сборки меняется каждую выкатку, и вкладки опрашивают его; у остального в имени хеш содержимого. */
    cacheControl: path.startsWith('_nuxt/builds/') ? 'no-cache' : 'public, max-age=31536000, immutable',
  }
}

/** Публикуется то, что браузер просит с `cdnURL`. Карты — никогда: в публичном бакете они раскрыли бы исходники, если сборка их
 *  не удалила. Сжатые копии — не под своим именем: их никто не просит, `.br` едет под именем самого файла. */
export function isPublishableAsset(path: string): boolean {
  return ASSETS_PREFIXES.some((prefix) => path.startsWith(prefix)) && !/\.(?:map|br|gz|zst)$/iu.test(path)
}
