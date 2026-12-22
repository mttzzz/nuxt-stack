/* Публичный бакет S3. Список файлов закрыт, поэтому о пропаже он отвечает 403. И самый доверчивый из возможных: раскодирует путь и идёт по
   `..`, — так утечка в тесте видна сразу. */

export interface Bucket {
  /** Адрес с именем бакета в пути, как у хранилища стенда. */
  url: string
  /** Ключ объекта → ответ. Чего здесь нет, того нет и в бакете. */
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
