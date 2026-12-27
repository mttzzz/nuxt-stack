/* A database with the schema of voice and the tables of a project that the server tests read. */

import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import { voiceSchema } from '../../src/voice/migrate.ts'
import { openTestDatabase } from '../jobs/database.ts'

export interface VoiceTestDatabase {
  url: string
  client: postgres.Sql
  /** A pool of its own: what one pod has. */
  pod: () => PostgresJsDatabase
  /** Empties everything and puts the people back; ids start at 1 again. */
  reset: () => Promise<void>
  close: () => Promise<void>
}

export const PEOPLE = [
  { id: 'anna', name: 'Анна Кравец', email: 'anna@example.com', note: 'ООО «Линия»' },
  { id: 'boris', name: 'Борис Савицкий', email: 'boris@example.com', note: null },
  { id: 'boss', name: 'Ольга Начальникова', email: 'boss@example.com', note: null },
]

export async function openVoiceDatabase(number: number): Promise<VoiceTestDatabase> {
  const { client, url } = await openTestDatabase(number)
  await client`set client_min_messages = warning`
  await client`drop schema if exists nuxt_stack_voice, nuxt_stack_uploads, nuxt_stack_operations cascade`
  await voiceSchema().run(client, () => undefined)
  await client`drop table if exists people, asked, tells, signals`
  await client`create table people (id text primary key, name text not null, email text not null, note text)`
  await client`create table asked (n serial primary key, ids text not null)`
  await client`create table tells (n serial primary key, person text not null, title text not null, text text not null, path text not null)`
  await client`create table signals (n serial primary key, ids text not null)`
  const pools: postgres.Sql[] = []

  async function reset(): Promise<void> {
    await client`
      truncate nuxt_stack_voice.messages, nuxt_stack_voice.replies, nuxt_stack_voice.files, nuxt_stack_voice.seen,
        nuxt_stack_voice.announcements, nuxt_stack_voice.announcement_views, nuxt_stack_voice.fulfilled, nuxt_stack_uploads.tickets,
        nuxt_stack_operations.operations, people, asked, tells, signals restart identity`
    await client`insert into people ${client(PEOPLE)}`
  }
  await reset()

  return {
    url,
    client,
    pod() {
      const pool = postgres(url, { max: 6, prepare: false, onnotice: () => {} })
      pools.push(pool)
      return drizzle({ client: pool })
    },
    reset,
    async close() {
      await Promise.all([client, ...pools].map((sql) => sql.end({ timeout: 5 })))
    },
  }
}

/** The lines of the log that the project's session reads, parsed. */
export const linesIn = (
  output: string,
): { id: number; what: string; state: string; page: string; voice: number; said: number; raw: string }[] =>
  output
    .split('\n')
    .filter((line) => line.startsWith('people-voice '))
    .map((raw) => ({ ...JSON.parse(raw.slice('people-voice '.length)), raw }))
