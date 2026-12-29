/* A real PgBouncer for the tests: the system's own, or else Debian's, fetched without root into the cache of the machine. */

import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

import { $ } from 'bun'

import { until } from '../../../src/test/inspect/wait.ts'

/* PgBouncer and what it needs beyond a slim image of Debian or Ubuntu. */
const PACKAGES = ['pgbouncer', 'libevent-2.1-7t64', 'libcares2']

async function fetched(): Promise<string> {
  const cache = join(homedir(), '.cache/nuxt-stack')
  const root = join(cache, 'pgbouncer')
  if (existsSync(join(root, 'usr/sbin/pgbouncer'))) return root
  await mkdir(cache, { recursive: true })
  /* Whole or not at all, and with lists of its own: those of the system are root's. */
  const own = await mkdtemp(join(cache, 'fetch-'))
  try {
    await mkdir(join(own, 'lists/partial'), { recursive: true })
    await mkdir(join(own, 'archives/partial'), { recursive: true })
    const apt = [`Dir::State::Lists=${own}/lists`, `Dir::Cache=${own}`, 'Debug::NoLocking=1'].flatMap((one) => [
      '-o',
      one,
    ])
    await $`apt-get ${apt} update && apt-get ${apt} download ${PACKAGES}`.cwd(join(own, 'archives')).quiet()
    for (const name of new Bun.Glob('*.deb').scanSync(join(own, 'archives'))) {
      await $`dpkg -x ${join(own, 'archives', name)} ${join(own, 'root')}`.quiet()
    }
    await rename(join(own, 'root'), root).catch((error: unknown) => {
      /* A neighbour was there first. */
      if (!existsSync(join(root, 'usr/sbin/pgbouncer'))) throw error
    })
  } finally {
    await rm(own, { recursive: true, force: true })
  }
  return root
}

function freePort(): number {
  const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
  probe.stop(true)
  return probe.port
}

export interface Pooler {
  /** The given database through the pooler. */
  url: string
  stop: () => Promise<void>
}

/** In front of the server of `database`, an address with a user and a password. */
export async function startPgBouncer(database: string, mode: 'transaction' | 'session'): Promise<Pooler> {
  const system = Bun.which('pgbouncer')
  const root = system === null ? await fetched() : undefined
  const dir = await mkdtemp(join(tmpdir(), 'pgbouncer-'))
  const behind = new URL(database)
  const url = new URL(database)
  url.hostname = '127.0.0.1'
  url.port = String(freePort())
  await writeFile(
    join(dir, 'users.txt'),
    `"${decodeURIComponent(behind.username)}" "${decodeURIComponent(behind.password)}"\n`,
  )
  await writeFile(
    join(dir, 'pgbouncer.ini'),
    `[databases]
* = host=${behind.hostname} port=${behind.port || '5432'}
[pgbouncer]
listen_addr = 127.0.0.1
listen_port = ${url.port}
unix_socket_dir =
auth_type = plain
auth_file = ${join(dir, 'users.txt')}
pool_mode = ${mode}
max_prepared_statements = 200
ignore_startup_parameters = extra_float_digits,options
${process.getuid?.() === 0 ? 'user = nobody' : ''}
`,
  )
  /* It does not run as root, which the tests are in a container: it becomes `nobody`, who has to read this. */
  await chmod(dir, 0o755)
  const child = Bun.spawn([system ?? join(root!, 'usr/sbin/pgbouncer'), join(dir, 'pgbouncer.ini')], {
    env: { ...process.env, ...(root && { LD_LIBRARY_PATH: join(root, 'usr/lib/x86_64-linux-gnu') }) },
    stdout: 'ignore',
    stderr: 'ignore',
  })
  const stop = async (): Promise<void> => {
    /* On a polite signal it waits for its clients to leave. */
    child.kill('SIGKILL')
    await child.exited
    await rm(dir, { recursive: true, force: true })
  }
  const isUp = await until(
    async () =>
      Bun.connect({ hostname: '127.0.0.1', port: Number(url.port), socket: { data() {} } }).then(
        (socket) => (socket.end(), true),
        () => false,
      ),
    10_000,
  )
  if (!isUp) {
    await stop()
    throw new Error('PgBouncer не поднялся')
  }
  return { url: url.href, stop }
}
