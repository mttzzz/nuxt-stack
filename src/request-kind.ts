/** Чтение ли это: `fetch` принимает и адрес с настройками, и готовый `Request`. */
export function isRead(input: RequestInfo | URL, init?: RequestInit): boolean {
  const method = init?.method ?? (input instanceof Request ? input.method : 'GET')
  return ['GET', 'HEAD'].includes(method.toUpperCase())
}
