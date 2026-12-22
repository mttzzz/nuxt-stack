import { once } from 'node:events'
import { connect, createServer, type AddressInfo, type Socket } from 'node:net'

import { openTestDatabase } from '../../jobs/database.ts'

/* Таблицы Better Auth и права рядом. Внешних ключей нет: удалить пользователя, оставив его сессию, тест обязан уметь. */
const TABLES = `
drop table if exists "user", "session", "account", "verification", "profiles", "profiles_gone";
create table "user" (
  "id" text primary key, "name" text not null, "email" text not null unique, "emailVerified" boolean not null,
  "image" text, "createdAt" timestamp not null, "updatedAt" timestamp not null
);
create table "session" (
  "id" text primary key, "token" text not null unique, "userId" text not null, "expiresAt" timestamp not null,
  "ipAddress" text, "userAgent" text, "createdAt" timestamp not null, "updatedAt" timestamp not null
);
create table "account" (
  "id" text primary key, "accountId" text not null, "providerId" text not null, "userId" text not null, "password" text,
  "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" timestamp,
  "refreshTokenExpiresAt" timestamp, "scope" text, "createdAt" timestamp not null, "updatedAt" timestamp not null
);
create table "verification" (
  "id" text primary key, "identifier" text not null, "value" text not null, "expiresAt" timestamp not null,
  "createdAt" timestamp not null, "updatedAt" timestamp not null
);
create table "profiles" (
  "userId" text primary key, "banned" boolean not null, "permissions" text[] not null, "partnerId" text
);
`

export async function openAccessDatabase() {
  const database = await openTestDatabase(76)
  await database.client.unsafe(TABLES)
  return database
}

export interface DatabaseProxy {
  /** Адрес базы через прокси. */
  url: string
  /** База пропала: соединения оборваны, новые отвергаются. */
  cut: () => Promise<void>
  restore: () => Promise<void>
  stop: () => Promise<void>
}

/** Прокси перед Postgres: сбой базы — настоящий, с тем, что в таком случае бросает драйвер. */
export async function startDatabaseProxy(databaseUrl: string): Promise<DatabaseProxy> {
  const target = new URL(databaseUrl)
  const sockets = new Set<Socket>()
  const server = createServer((client) => {
    const upstream = connect(Number(target.port || 5432), target.hostname)
    for (const [socket, peer] of [
      [client, upstream],
      [upstream, client],
    ] as const) {
      sockets.add(socket)
      socket.on('error', () => {})
      socket.on('close', () => {
        sockets.delete(socket)
        peer.destroy()
      })
      socket.pipe(peer)
    }
  })
  const listen = async (port: number): Promise<void> => {
    server.listen(port, '127.0.0.1')
    await once(server, 'listening')
  }
  const cut = async (): Promise<void> => {
    if (!server.listening) return
    const closed = once(server, 'close')
    server.close()
    for (const socket of sockets) socket.destroy()
    await closed
  }

  await listen(0)
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- у сервера TCP адрес — объект */
  const { port } = server.address() as AddressInfo
  const url = new URL(databaseUrl)
  url.host = `127.0.0.1:${port}`
  return { url: url.href, cut, restore: () => listen(port), stop: cut }
}
