import { boolean, integer, json, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core'

import { defineTables, watch } from '../../src/realtime/changes/index.ts'
import type { TestDatabase } from '../jobs/database.ts'

/* A small portal: claims of partners, their lines, and people in groups. */

export const claims = pgTable('claims', {
  id: integer('id').primaryKey(),
  partnerId: integer('partner_id').notNull(),
  title: text('title').notNull().default(''),
  /** `json` has no equality in Postgres. */
  extra: json('extra'),
  isPaid: boolean('is_paid').notNull().default(false),
  syncedAt: timestamp('synced_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }),
})

export const members = pgTable(
  'members',
  { groupId: text('group_id').notNull(), userId: text('user_id').notNull(), role: text('role').notNull().default('') },
  (table) => [primaryKey({ columns: [table.groupId, table.userId] })],
)

/** No primary key at all. */
export const visits = pgTable('visits', { page: text('page').notNull(), count: integer('count').notNull() })

export const tables = defineTables({
  claims: watch(claims, ['id', 'partnerId'], (row) => [`item/claims/${row.id}`, `group/partner-${row.partnerId}`], {
    noise: ['syncedAt'],
  }),
  members: watch(members, ['groupId'], (row) => [`group/${row.groupId}`]),
  visits: 'nobody looks at it live',
})

export async function createTables({ client }: TestDatabase): Promise<void> {
  await client.unsafe(`
    drop schema if exists nuxt_stack_realtime cascade;
    drop table if exists claims, members, visits cascade;
    create table claims (
      id int primary key, partner_id int not null, title text not null default '', extra json,
      is_paid boolean not null default false, synced_at timestamptz, updated_at timestamptz
    );
    create table members (group_id text not null, user_id text not null, role text not null default '', primary key (group_id, user_id));
    create table visits (page text not null, count int not null);
  `)
}
