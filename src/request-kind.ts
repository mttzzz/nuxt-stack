/** Whether this is a read: `fetch` accepts both a URL with options and a ready `Request`. */
export function isRead(input: RequestInfo | URL, init?: RequestInit): boolean {
  const method = init?.method ?? (input instanceof Request ? input.method : 'GET')
  return ['GET', 'HEAD'].includes(method.toUpperCase())
}
