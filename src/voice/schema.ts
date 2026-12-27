/* A schema of its own, like that of operation keys: the project's drizzle-kit does not see it, the migrator step `./migrate.ts` installs it. No
   foreign keys into the project's tables: a person is text, names come from `people`. */

import { sql } from 'drizzle-orm'
import { bigint, boolean, integer, jsonb, pgSchema, primaryKey, text, timestamp } from 'drizzle-orm/pg-core'

import type { VoiceAttachment } from './types.ts'

export const SCHEMA_NAME = 'nuxt_stack_voice'
/* The purpose of the files among the tickets of `/uploads`, and their folder in the storage. */
export const PURPOSE = 'nuxt-stack/voice'

const voice = pgSchema(SCHEMA_NAME)
const instant = (name: string) => timestamp(name, { withTimezone: true })

export const messages = voice.table('messages', {
  id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
  person: text('person').notNull(),
  text: text('text').notNull(),
  /** The page the message is about, in the words of the menu. */
  page: text('page').notNull().default(''),
  /** The address that was on the screen, inside the portal. */
  path: text('path').notNull().default('/'),
  /** The operation key it was written under. The keys themselves live for a day, and a tab may try again later than that. */
  sentAs: text('sent_as'),
  context: jsonb('context').$type<VoiceAttachment[]>().notNull().default([]),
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
  /** The same of a transcript the command has written: its line says so. */
  transcriptSignal: boolean('transcript_signal').notNull().default(false),
})

export const replies = voice.table('replies', {
  id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
  messageId: integer('message_id').notNull(),
  /** Who wrote it; `null`: the command in the pod. */
  author: text('author'),
  isTeam: boolean('is_team').notNull(),
  text: text('text').notNull(),
  newsVersion: text('news_version'),
  /** What the person answers with it: a reply of the same message, `0` for the message itself. */
  quoted: integer('quoted'),
  /** Where the person was, when it is not the page of the message. */
  page: text('page'),
  path: text('path'),
  /** As of a message. */
  sentAs: text('sent_as'),
  createdAt: instant('created_at').notNull().defaultNow(),
  /** The author of the message has seen it; only of replies of the team. */
  readAt: instant('read_at'),
  /** `tell` has handed it over. */
  toldAt: instant('told_at'),
  tellTries: integer('tell_tries').notNull().default(0),
})

/** A file of a message or of a reply of its author. Deleting a row releases its object to the clean-up (`./migrate.ts`). */
export const files = voice.table('files', {
  /** Stands in addresses and in a command line, and says nothing about the order. */
  id: text('id')
    .primaryKey()
    .default(sql`gen_random_uuid()::text`),
  messageId: integer('message_id').notNull(),
  replyId: integer('reply_id'),
  position: integer('position').notNull().default(0),
  key: text('key').notNull(),
  name: text('name').notNull(),
  type: text('type').notNull(),
  size: bigint('size', { mode: 'number' }).notNull(),
  /** Only of a voice recording, and so are the fields below. */
  seconds: integer('seconds'),
  peaks: jsonb('peaks').$type<number[]>(),
  /** `null` until a machine has read it; `''`: no speech in it. */
  transcript: text('transcript'),
  /** The machine could not read it: nothing more is waited for. */
  failed: boolean('failed').notNull().default(false),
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
