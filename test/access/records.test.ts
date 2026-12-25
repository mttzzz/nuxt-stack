import { describe, expect, test } from 'bun:test'

import { createRecords, nowhere } from '../../src/test/access/records.ts'

const records = createRecords(
  {
    client: { own: 'c-own', foreign: 'c-foreign' },
    company: { own: 'co-own', foreign: 'co-foreign' },
    status: 'st-common',
    projectStatus: { own: 'ps-own', foreign: 'ps-foreign' },
    lead: { own: '100500', foreign: '100501' },
    email: { foreign: 'stranger@example.com' },
  },
  { own: 'https://files.example.com/own.pdf', foreign: 'https://files.example.com/foreign.pdf' },
)
const CLIENT = [{ label: 'foreign', value: 'c-foreign' }]
const LEAD = [{ label: 'foreign', value: '100501' }]

describe('вид записи узнаётся по имени', () => {
  test.each([
    ['/api/clients/', 'id', 'c-own'],
    ['/api/admin/my-clients/', 'id', 'c-own'],
    ['/api/orders/', 'clientId', 'c-own'],
    ['/api/companies/', 'id', 'co-own'],
    ['/api/statuses/', 'id', 'st-common'],
    ['/api/project-statuses/', 'id', 'ps-own'],
    ['/api/projects/:id/statuses/', 'id', 'st-common'],
    ['/api/project/statuses/', 'id', 'ps-own'],
    ['/api/leads/', '', '100500'],
  ])('%s:%s', (path, name, own) => {
    expect(records.ofParameter(path, name)?.own).toBe(own)
  })

  test.each([
    ['/api/profile/', 'id'],
    ['/api/subclients/', 'id'],
  ])('%s:%s — не описан', (path, name) => {
    expect(records.ofParameter(path, name)).toBeUndefined()
  })

  test.each<[string, unknown, { label: string; value: string }[]]>([
    ['clientId', 'c-own', CLIENT],
    ['toClientId', '', CLIENT],
    ['client_id', '', CLIENT],
    ['clientIds', '', CLIENT],
    ['amoCRMLeadId', 0, LEAD],
    ['statusId', 'st-common', []],
    ['name', 'Проба', []],
    /* A checkbox, although it is named after files. */
    ['renameFiles', true, []],
    /* The name is someone else's, but the value is of one's own record. */
    ['target', 'c-own', CLIENT],
  ])('поле %s', (field, value, expected) => {
    expect(records.foreignOf({ path: [field], value })).toEqual({ isFile: false, records: expected })
  })

  test('a field named as a plain link holds no stored file', () => {
    const files = { own: 'https://files.example.com/own.pdf', foreign: 'https://files.example.com/foreign.pdf' }
    const linked = createRecords({}, files, ['feedbackUrl'])
    expect(linked.foreignOf({ path: ['feedback_url'], value: '' })).toEqual({ isFile: false, records: [] })
    expect(linked.foreignOf({ path: ['fileUrl'], value: '' })?.isFile).toBe(true)
  })

  test.each(['apiKey', 'secretKey', 'accessKey', 'key', 'keys', 'positionKey'])(
    'a key that names no stored file is no file: %s',
    (field) => {
      expect(records.foreignOf({ path: [field], value: '' })).toEqual({ isFile: false, records: [] })
    },
  )

  test.each(['fileUrl', 'image', 'avatar', 'pdfFile', 'storageKey', 'url', 'pdfKey', 'fileKeys'])(
    'поле %s — адрес файла',
    (field) => {
      expect(records.foreignOf({ path: [field], value: '' })).toEqual({
        isFile: true,
        records: [{ label: 'foreign', value: 'https://files.example.com/foreign.pdf' }],
      })
    },
  )

  test('похоже на id или файл, но не описано', () => {
    expect(records.foreignOf({ path: ['supplierId'], value: '' })).toBeUndefined()
    expect(createRecords({}).foreignOf({ path: ['fileUrl'], value: '' })).toBeUndefined()
    /* Not an id, although it ends in one. */
    expect(records.foreignOf({ path: ['paid'], value: '' })).toEqual({ isFile: false, records: [] })
  })
})

describe('a refusal of the form must not pass for a refusal of rights', () => {
  const rooms = createRecords({
    room: { own: '1', foreign: '2' },
    client: { own: 'c-own', foreign: 'c-foreign' },
    status: 'st-new',
  })
  const at = (field: string, value: unknown) => rooms.foreignOf({ path: [field], value })

  test.each<[string, string, unknown]>([
    ['a sample was taken instead of our record', 'clientId', 'Проба'],
    ['only an empty list was taken', 'clientIds', []],
    ['only an empty object was taken', 'client', {}],
  ])('%s: nothing to compare with', (_name, field, value) => {
    expect(at(field, value)).toBeUndefined()
  })
  test('the project put a value of its own: that is what the endpoint takes', () => {
    expect(at('clientId', 'c-another')?.records).toEqual(CLIENT)
  })
  test('a short number is our room only under its own name', () => {
    expect(at('roomId', 1)?.records).toEqual([{ label: 'foreign', value: '2' }])
    expect(at('minutes', 1)?.records).toEqual([])
  })
  test('a kind without an owner has nothing foreign, whatever was taken', () => {
    expect(at('status', 'Проба')?.records).toEqual([])
  })
  test('files without a foreign one are not described', () => {
    const files = createRecords({}, { own: 'https://files.example.com/own.pdf' })
    expect(files.foreignOf({ path: ['fileUrl'], value: 'https://files.example.com/own.pdf' })).toBeUndefined()
  })
})

test('метка находит id целиком, а короткое число не ищет вовсе', () => {
  const { marks } = createRecords({ client: { own: '1', foreign: '2' }, order: { own: 'o-1', foreign: 'o-100' } })
  expect(marks.map(({ value }) => value)).toEqual(['o-100'])
  expect(['{"id":"o-100"}', '/orders/o-100/', 'o-100,o-7'].filter((text) => marks[0]!.token.test(text))).toHaveLength(3)
  expect(['o-1001', 'zoo-100', 'o-10'].filter((text) => marks[0]!.token.test(text))).toEqual([])
})

test.each([
  ['cm4x8k2p10000v8l5g7h2d9qz', /^cm4x8k2p10000v8l5g7[a-z\d]{6}$/u],
  ['7c1f0f2e-5a1b-4c3d-8e9f-0a1b2c3d4e5f', /^7c1f0f2e-5a1b-4c3d-8e9f-0a1b2c[\da-f]{6}$/u],
  ['12', /^900000012$/u],
  ['2147483647', /^2147[0-4]\d{5}$/u],
  ['stranger@example.com', /^stranger@examp[a-z]{2}\.[a-z]{3}$/u],
])('id, под которым записи нет, — того же вида: %s', (id, pattern) => {
  expect(nowhere(id)).toMatch(pattern)
  expect(nowhere(id)).not.toBe(id)
})
