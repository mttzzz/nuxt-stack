import type { Server } from 'bun'

import { createStorage, type Storage, type StorageConfig, type StorageOptions } from '../../src/storage/index.ts'

const servers: Server<undefined>[] = []

export function stopServers(): void {
  for (const server of servers.splice(0)) void server.stop(true)
}

export const configOf = (host: string): StorageConfig => ({
  doSpacesBucket: 'my-bucket',
  doSpacesUrl: host,
  doSpacesKey: 'key',
  doSpacesSecret: 'secret',
  doSpacesForcePathStyle: true,
})

/** Storage on top of a server with preset responses: one per request, the last one repeats. `requests` is what arrived. */
export function fakeS3(
  responses: Array<() => Response>,
  options: Partial<StorageOptions> = {},
): { storage: Storage; requests: Request[] } {
  const requests: Request[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      requests.push(request)
      const respond = responses[Math.min(requests.length, responses.length) - 1]
      return respond?.() ?? new Response(null, { status: 500 })
    },
  })
  servers.push(server)
  const config = configOf(`127.0.0.1:${String(server.port)}`)
  return { storage: createStorage(() => config, { acl: 'public-read', ...options }), requests }
}

export const s3Error = (status: number, code: string) => (): Response =>
  new Response(`<Error><Code>${code}</Code><Message>отказ ${code}</Message></Error>`, { status })
