import { createStorage, storageConfigFromEnv } from '@mttzzz/nuxt-stack/storage'
import { createUploads } from '@mttzzz/nuxt-stack/uploads'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import { FILE_RULES } from '../../shared/utils/file-rules'

export const db = drizzle({ client: postgres(process.env.POSTGRES_URL!, { prepare: false }) })

export const uploads = createUploads({
  db,
  storage: createStorage(() => storageConfigFromEnv(), { acl: 'private' }),
  relayUrl: '/api/uploads',
  purposes: { deal: { rule: FILE_RULES.deal, folder: (dealId) => `uploads-app/${dealId}` } },
})
