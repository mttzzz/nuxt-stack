import { expect, test } from 'bun:test'

import { createBodyLimit } from '../../src/server/body-limit.ts'

const MEGABYTE = 1024 * 1024
const limit = createBodyLimit({
  '/api/files/*/content': 512,
  '/api/files/small/content': 1,
  '/api/*/*/content': 200,
})

const declared = (path: string, mb: number) =>
  limit(
    new Request(`http://localhost${path}`, {
      method: 'PUT',
      headers: { 'content-length': String(mb * MEGABYTE) },
    }),
  )

test.each([
  ['the pattern', '/api/files/7f3a/content', 300, true],
  ['the pattern, with a query', '/api/files/7f3a/content?part=2', 300, true],
  ['over the limit of the pattern', '/api/files/7f3a/content', 513, false],
  ['the neighbour without the end', '/api/files/7f3a', 300, false],
  ['a longer address', '/api/files/7f3a/content/more', 300, false],
  ['two segments for one star', '/api/files/7f/3a/content', 300, false],
  ['an empty segment', '/api/files//content', 129, false],
  ['the exact address before the pattern', '/api/files/small/content', 2, false],
  ['the first of two patterns', '/api/files/x/content', 201, true],
  ['the second pattern', '/api/books/x/content', 199, true],
  ['no pattern', '/api/other', 128, true],
])('%s: %s, %d MB', async (_name, path, mb, passes) => {
  const answer = declared(path, mb)
  expect(answer instanceof Response).toBe(!passes)
  if (!(answer instanceof Response)) return
  expect(answer.status).toBe(413)
  expect(await answer.json()).toMatchObject({ data: { code: 'BODY_TOO_LARGE' } })
})

test('a body without a declared size is counted along the way, by the limit of its pattern', async () => {
  const small = createBodyLimit({ '/api/files/*/content': 1 })
  const sent = (mb: number) => {
    const chunk = new Uint8Array(MEGABYTE / 2)
    let left = mb * 2
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (left === 0) controller.close()
        else controller.enqueue(chunk)
        left -= 1
      },
    })
    const answer = small(
      new Request('http://localhost/api/files/7f3a/content', {
        method: 'PUT',
        headers: { 'transfer-encoding': 'chunked' },
        body,
      }),
    )
    if (answer instanceof Response) throw new Error('refused before it was read')
    return answer.arrayBuffer()
  }
  expect((await sent(1)).byteLength).toBe(MEGABYTE)
  await expect(sent(2)).rejects.toMatchObject({ statusCode: 413 })
})
