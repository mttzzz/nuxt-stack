/** Storage fields in the project's `runtimeConfig`; Nitro fills them from `NUXT_DO_SPACES_*`. */
export interface StorageConfig {
  doSpacesBucket?: string
  /** `host[:port]` without scheme and bucket. */
  doSpacesUrl?: string
  doSpacesKey?: string
  doSpacesSecret?: string
  /** Path-style bucket addressing over http (the lane's RustFS) instead of a subdomain over https
   *  (DO Spaces). Comes from the environment as a string. */
  doSpacesForcePathStyle?: boolean | string
}

/** Config from the environment, for scripts and tests, which have no `runtimeConfig`. */
export function storageConfigFromEnv(env: Record<string, string | undefined> = process.env): StorageConfig {
  return {
    doSpacesBucket: env.NUXT_DO_SPACES_BUCKET,
    doSpacesUrl: env.NUXT_DO_SPACES_URL,
    doSpacesKey: env.NUXT_DO_SPACES_KEY,
    doSpacesSecret: env.NUXT_DO_SPACES_SECRET,
    doSpacesForcePathStyle: env.NUXT_DO_SPACES_FORCE_PATH_STYLE,
  }
}

export interface Credentials {
  bucket: string
  host: string
  key: string
  secret: string
  /** Signing region. */
  region: string
  pathStyle: boolean
}

/** Validated credentials. An empty field is an error naming the variables: with an empty key the storage would return a bare 403. */
export function credentialsOf(config: StorageConfig): Credentials {
  const { doSpacesBucket: bucket, doSpacesUrl: host, doSpacesKey: key, doSpacesSecret: secret } = config
  if (!bucket || !host || !key || !secret) {
    const missing = Object.entries({ BUCKET: bucket, URL: host, KEY: key, SECRET: secret })
      .filter(([, value]) => !value)
      .map(([name]) => `NUXT_DO_SPACES_${name}`)
    throw new Error(`хранилище не настроено: не заданы ${missing.join(', ')}`)
  }
  return { bucket, host, key, secret, region: 'fra1', pathStyle: isPathStyle(config) }
}

function isPathStyle({ doSpacesForcePathStyle: flag }: StorageConfig): boolean {
  return flag === true || flag === 'true'
}

/** Public bucket URL without a trailing slash. It needs no key or secret, so the config is not validated. */
export function publicBaseUrl(config: StorageConfig): string {
  const { doSpacesBucket: bucket = '', doSpacesUrl: host = '' } = config
  return isPathStyle(config) ? `http://${host}/${bucket}` : `https://${bucket}.${host}`
}
