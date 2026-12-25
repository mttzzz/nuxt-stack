import type { MigrationStep } from '../migrate/index.ts'
import type { FlowList } from './index.ts'

const INSTALL = `
  create schema if not exists nuxt_stack_flows;
  create table nuxt_stack_flows.flows (
    name text primary key,
    title text not null,
    kind text not null,
    every_seconds integer,
    done bigint not null default 0,
    empty bigint not null default 0,
    refused bigint not null default 0,
    skipped bigint not null default 0,
    items bigint not null default 0,
    declared_at timestamptz not null default now(),
    last_success_at timestamptz,
    last_failure_at timestamptz,
    last_reason text
  );
`

/**
 * Migrator step: creates the heartbeat table, owned by the migrator role, and brings its rows in line with
 * the list of flows. It does not touch the counters, and deletes the row of a flow that is no longer in the
 * list: it would stay silent forever, and the alert about it would never end.
 * `appRole` is the pods' role, if it is a different role: it is granted only the recording of outcomes.
 */
export function flowsSchema({ flows, appRole }: { flows: FlowList; appRole?: string }): MigrationStep {
  return {
    name: 'flows',
    async run(client, log) {
      const [found] = await client<Array<{ installed: boolean }>>`
        select to_regclass('nuxt_stack_flows.flows') is not null as installed`
      if (found?.installed === true) log('схема актуальна')
      else {
        await client.begin((sql) => sql.unsafe(INSTALL))
        log('схема установлена')
      }
      /* The old pods also write during a rollout, so only the differences are touched: any `on conflict`
         would wait for them even on rows where there is nothing to change. */
      const removed = await client<Array<{ name: string }>>`
        with declared as (
          select key as name, value ->> 'title' as title, value ->> 'kind' as kind,
            (value ->> 'everySeconds')::integer as every_seconds
          from jsonb_each(${client.json(flows)})
        ), added as (
          insert into nuxt_stack_flows.flows (name, title, kind, every_seconds)
          select * from declared where name not in (select name from nuxt_stack_flows.flows)
        ), changed as (
          update nuxt_stack_flows.flows as flow
          set title = declared.title, kind = declared.kind, every_seconds = declared.every_seconds
          from declared
          where flow.name = declared.name and (flow.title, flow.kind, flow.every_seconds)
            is distinct from (declared.title, declared.kind, declared.every_seconds)
        )
        delete from nuxt_stack_flows.flows where name not in (select name from declared) returning name`
      if (removed.length > 0) log(`удалены вместе со счётчиками: ${removed.map(({ name }) => name).join(', ')}`)
      if (appRole === undefined) return
      await client`grant usage on schema nuxt_stack_flows to ${client(appRole)}`
      await client`
        grant select, update (done, empty, refused, skipped, items, last_success_at, last_failure_at, last_reason)
        on nuxt_stack_flows.flows to ${client(appRole)}`
    },
  }
}
