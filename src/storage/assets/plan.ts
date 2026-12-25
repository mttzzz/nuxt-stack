/** Prefixes whose URLs Nuxt rewrites to `cdnURL`: build chunks and fonts. */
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

/** How a build file is served; `path` is relative to the public directory and is also the object key. */
export function planAssetUpload(path: string): PlannedAsset {
  const extension = /\.(?<name>[^./]+)$/u.exec(path)?.groups?.name?.toLowerCase() ?? ''
  return {
    key: path,
    contentType: CONTENT_TYPES[extension] ?? 'application/octet-stream',
    /* The build manifest changes with every rollout, and tabs poll it; everything else has a content hash in its name. */
    cacheControl: path.startsWith('_nuxt/builds/') ? 'no-cache' : 'public, max-age=31536000, immutable',
  }
}

/** What the browser requests from `cdnURL` is published. Source maps never are: in a public bucket they
 *  would expose the sources if the build did not delete them. Compressed copies are not published under
 *  their own names: nobody requests them, `.br` goes under the name of the file itself. */
export function isPublishableAsset(path: string): boolean {
  return ASSETS_PREFIXES.some((prefix) => path.startsWith(prefix)) && !/\.(?:map|br|gz|zst)$/iu.test(path)
}
