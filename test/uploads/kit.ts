import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import { mockEvent } from 'nitro/h3'
import postgres from 'postgres'

import { createStorage, type Storage, type StorageAcl, storageConfigFromEnv } from '../../src/storage/index.ts'
import type { UploadTicket } from '../../src/uploads/index.ts'
import { uploadsSchema } from '../../src/uploads/migrate.ts'
import { openTestDatabase } from '../jobs/database.ts'

/* The real Postgres and S3 of the lane. */

export const storageEnv: Record<string, string> = JSON.parse(process.env.HOSTSTACK_SERVER_ENV_JSON ?? '{}')

/** The lane's storage; `host` is a wrong address where there is none. */
export const openStorage = (acl: StorageAcl = 'private', host?: string): Storage =>
  createStorage(() => ({ ...storageConfigFromEnv(storageEnv), ...(host !== undefined && { doSpacesUrl: host }) }), {
    acl,
  })

export interface UploadsTestDatabase {
  url: string
  client: postgres.Sql
  db: PostgresJsDatabase
  close: () => Promise<void>
}

/** A database with fresh tickets and the project's table of records. */
export async function openUploadsDatabase(number: number): Promise<UploadsTestDatabase> {
  const { client, url } = await openTestDatabase(number)
  await client`set client_min_messages = warning`
  await client`drop schema if exists nuxt_stack_uploads, nuxt_stack_operations cascade`
  await uploadsSchema().run(client, () => undefined)
  await client`drop table if exists files`
  await client`create table files (
    id serial primary key, deal text not null, key text not null, name text not null, type text not null,
    size bigint not null, title text not null)`
  const pool = postgres(url, { max: 10, prepare: false, onnotice: () => {} })
  return {
    url,
    client,
    db: drizzle({ client: pool }),
    async close() {
      await Promise.all([pool.end({ timeout: 5 }), client.end({ timeout: 5 })])
    },
  }
}

/** A request of a signed-in person. */
export const eventOf = (userId: string, path = '/api/deals/1/files') =>
  Object.assign(mockEvent(`http://localhost${path}`, { method: 'POST' }), { context: { user: { id: userId } } })

export interface Sample {
  name: string
  type: string
  body: Uint8Array<ArrayBuffer>
}

const bytes = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(Buffer.from(text, 'latin1'))

/** Files that have only the start of their format: the package looks no further. */
export const SAMPLES = {
  pdf: { name: 'договор № 7.pdf', type: 'application/pdf', body: bytes('%PDF-1.7\n1 0 obj') },
  png: { name: 'фото.png', type: 'image/png', body: bytes('\u0089PNG\r\n\u001A\n\u0000\u0000\u0000\rIHDR') },
  jpg: { name: 'фото.jpg', type: 'image/jpeg', body: bytes('\u00FF\u00D8\u00FF\u00E0\u0000\u0010JFIF') },
  html: { name: 'фото.jpg', type: 'image/jpeg', body: bytes('<!doctype html><script>alert(1)</script>') },
  zeros: { name: 'договор.pdf', type: 'application/pdf', body: new Uint8Array(5_000) },
} satisfies Record<string, Sample>

/** Puts a file by a ticket, as a browser does; answers with the storage's status. */
export async function putBy(ticket: UploadTicket, body: Uint8Array<ArrayBuffer>, headers = {}): Promise<number> {
  const response = await fetch(ticket.uploadUrl, { method: 'PUT', headers: { ...ticket.headers, ...headers }, body })
  await response.arrayBuffer()
  return response.status
}
