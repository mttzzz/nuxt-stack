import { afterAll, beforeAll, describe, expect, it, setSystemTime } from 'bun:test'

import type { Credentials } from '../../src/storage/credentials.ts'
import { presignRequest, signRequest } from '../../src/storage/sigv4.ts'

/* A canonicalization error shows up only as a 403 from the storage. Signatures are checked against the
   examples in the AWS documentation (Signature Version 4, «Examples: Signature Calculations» and
   «Using Query Parameters»): keys, bucket and date are from there. */

const AWS: Credentials = {
  bucket: 'examplebucket',
  host: 's3.amazonaws.com',
  key: 'AKIAIOSFODNN7EXAMPLE',
  secret: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  region: 'us-east-1',
  pathStyle: false,
}

beforeAll(() => setSystemTime(new Date('2013-05-24T00:00:00.000Z')))
afterAll(() => setSystemTime())

const authorization = (signedHeaders: string, signature: string): string =>
  'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, ' +
  `SignedHeaders=${signedHeaders}, Signature=${signature}`

describe('подпись в заголовке — эталоны AWS', () => {
  it('GET с Range', () => {
    const signed = signRequest(AWS, { method: 'GET', key: 'test.txt', headers: { range: 'bytes=0-9' } })

    expect(signed.url).toBe('https://examplebucket.s3.amazonaws.com/test.txt')
    expect(signed.headers.authorization).toBe(
      authorization(
        'host;range;x-amz-content-sha256;x-amz-date',
        'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
      ),
    )
  })

  it('PUT с телом: хэш тела входит в подпись, `$` в ключе кодируется', () => {
    const signed = signRequest(AWS, {
      method: 'PUT',
      key: 'test$file.text',
      headers: { date: 'Fri, 24 May 2013 00:00:00 GMT', 'x-amz-storage-class': 'REDUCED_REDUNDANCY' },
      body: new TextEncoder().encode('Welcome to Amazon S3.'),
    })

    expect(signed.url).toBe('https://examplebucket.s3.amazonaws.com/test%24file.text')
    expect(signed.headers.authorization).toBe(
      authorization(
        'date;host;x-amz-content-sha256;x-amz-date;x-amz-storage-class',
        '98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd',
      ),
    )
  })

  it('параметры запроса подписываются по алфавиту, в каком бы порядке их ни передали', () => {
    const signed = signRequest(AWS, { method: 'GET', key: '', query: { prefix: 'J', 'max-keys': '2' } })

    expect(signed.url).toBe('https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J')
    expect(signed.headers.authorization).toBe(
      authorization(
        'host;x-amz-content-sha256;x-amz-date',
        '34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7',
      ),
    )
  })
})

describe('подписанная ссылка', () => {
  it('GET — эталон AWS', () => {
    expect(presignRequest(AWS, { method: 'GET', key: 'test.txt', expiresIn: 86_400 })).toBe(
      'https://examplebucket.s3.amazonaws.com/test.txt' +
        '?X-Amz-Algorithm=AWS4-HMAC-SHA256' +
        '&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request' +
        '&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host' +
        '&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
    )
  })

  /* `encodeURIComponent` leaves `!'()*` raw, but the storage encodes them: the signature would be computed over a different path. */
  it('ключ с пробелом, кириллицей и `!*()` закодирован по правилам SigV4, «/» остаётся разделителем', () => {
    const url = presignRequest(AWS, { method: 'GET', key: "a b/№1 (x)!*'.pdf", expiresIn: 60 })

    expect(url).toStartWith('https://examplebucket.s3.amazonaws.com/a%20b/%E2%84%961%20%28x%29%21%2A%27.pdf?')
  })

  it.each([1, 604_800])('срок %i с допустим', (expiresIn) => {
    const url = new URL(presignRequest(AWS, { method: 'GET', key: 'a', expiresIn }))

    expect(url.searchParams.get('X-Amz-Expires')).toBe(String(expiresIn))
  })

  it.each([0, -1, 604_801, 1.5, Number.NaN])('срок %p с — TypeError: такую ссылку хранилище не примет', (expiresIn) => {
    expect(() => presignRequest(AWS, { method: 'GET', key: 'a', expiresIn })).toThrow(TypeError)
  })
})
