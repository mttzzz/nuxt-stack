/** Поля хранилища в `runtimeConfig` проекта; Nitro заполняет их из `NUXT_DO_SPACES_*`. */
export interface StorageConfig {
  doSpacesBucket?: string
  /** `хост[:порт]` без схемы и бакета. */
  doSpacesUrl?: string
  doSpacesKey?: string
  doSpacesSecret?: string
  /** Адресация бакета путём по http (RustFS дорожки) вместо поддомена по https (DO Spaces). Из окружения приходит строкой. */
  doSpacesForcePathStyle?: boolean | string
}

/** Конфиг из окружения — для скриптов и тестов, где `runtimeConfig` нет. */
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
  /** Регион подписи. */
  region: string
  pathStyle: boolean
}

/** Проверенные креды. Пустое поле — ошибка с именами переменных: с пустым ключом хранилище ответило бы голым 403. */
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

/** Публичный адрес бакета без завершающего слэша. Ключ и секрет ему не нужны, поэтому конфиг не проверяется. */
export function publicBaseUrl(config: StorageConfig): string {
  const { doSpacesBucket: bucket = '', doSpacesUrl: host = '' } = config
  return isPathStyle(config) ? `http://${host}/${bucket}` : `https://${bucket}.${host}`
}
