/* A public S3 bucket. Listing files is not allowed, so it responds with 403 to a missing one.
   And the most trusting one possible: it decodes the path and follows `..`,
   so a leak is immediately visible in a test. */

export interface Bucket {
  /** URL with the bucket name in the path, as in the test stand's storage. */
  url: string
  /** Object key → response. What is not here is not in the bucket either. */
  objects: Map<string, () => Response | Promise<Response>>
  requests: Request[]
  stop: () => Promise<void>
}

export function startBucket(): Bucket {
  const objects: Bucket['objects'] = new Map()
  const requests: Request[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 60,
    fetch(request) {
      requests.push(request)
      const { pathname } = new URL(decodeURIComponent(new URL(request.url).pathname), request.url)
      const reply = objects.get(pathname.replace('/my-bucket/', ''))
      return reply?.() ?? new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403 })
    },
  })
  return {
    url: `http://127.0.0.1:${String(server.port)}/my-bucket`,
    objects,
    requests,
    stop: () => server.stop(true),
  }
}
