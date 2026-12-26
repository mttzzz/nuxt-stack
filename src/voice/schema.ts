/* A schema of its own, like that of operation keys: the project's drizzle-kit does not see it, the migrator step `./migrate.ts` installs it. No
   foreign keys into the project's tables: a person is text, names come from `people`. */

import { boolean, integer, jsonb, pgSchema, primaryKey, text, timestamp } from 'drizzle-orm/pg-core'

import type { VoiceAttachment } from './types.ts'

export const SCHEMA_NAME = 'nuxt_stack_voice'

const voice = pgSchema(SCHEMA_NAME)
const instant = (name: string) => timestamp(name, { withTimezone: true })

/** A file of a message: what `/uploads` accepted. */
export interface StoredFile {
  key: string
  name: string
  type: string
  size: number
}

export const messages = voice.table('messages', {
  id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
  person: text('person').notNull(),
  text: text('text').notNull(),
  /** The page the message is about, in the words of the menu. */
  page: text('page').notNull().default(''),
  /** The address that was on the screen, inside the portal. */
  path: text('path').notNull().default('/'),
  context: jsonb('context').$type<VoiceAttachment[]>().notNull().default([]),
  files: jsonb('files').$type<StoredFile[]>().notNull().default([]),
  state: text('state', { enum: ['open', 'taken', 'answered', 'done'] })
    .notNull()
    .default('open'),
  createdAt: instant('created_at').notNull().defaultNow(),
  takenAt: instant('taken_at'),
  doneAt: instant('done_at'),
  /** The news entry that fulfilled the message. */
  doneVersion: text('done_version'),
  /** When the log line of the message was last due: an open one is printed again an hour later. */
  printedAt: instant('printed_at').notNull().defaultNow(),
  /** Changed past the server, by the command in the pod: the tick prints the line and signals the tabs. */
  signal: boolean('signal').notNull().default(false),
})

export const replies = voice.table('replies', {
  id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
  messageId: integer('message_id').notNull(),
  /** Who wrote it; `null`: the command in the pod. */
  author: text('author'),
  isTeam: boolean('is_team').notNull(),
  text: text('text').notNull(),
  newsVersion: text('news_version'),
  createdAt: instant('created_at').notNull().defaultNow(),
  /** The author of the message has seen it; only of replies of the team. */
  readAt: instant('read_at'),
  /** `tell` has handed it over. */
  toldAt: instant('told_at'),
  tellTries: integer('tell_tries').notNull().default(0),
})

export const seen = voice.table('seen', {
  person: text('person').primaryKey(),
  version: text('version').notNull(),
})

export const announcements = voice.table('announcements', {
  id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
  version: text('version').notNull(),
  startedAt: instant('started_at').notNull().defaultNow(),
  expiresAt: instant('expires_at').notNull(),
  endedAt: instant('ended_at'),
  endReason: text('end_reason', { enum: ['withdrawn', 'replaced'] }),
  startedBy: text('started_by'),
})

export const announcementViews = voice.table(
  'announcement_views',
  {
    announcementId: integer('announcement_id').notNull(),
    person: text('person').notNull(),
    seenAt: instant('seen_at').notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.announcementId, table.person] })],
)

/** The claim of «this entry has fulfilled this message»: once per pair, whatever the number of pods. */
export const fulfilled = voice.table(
  'fulfilled',
  {
    messageId: integer('message_id').notNull(),
    version: text('version').notNull(),
  },
  (table) => [primaryKey({ columns: [table.messageId, table.version] })],
)
