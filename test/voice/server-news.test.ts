import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { readNews } from '../../src/voice/news.ts'

/* The news files as the build reads them. */

let root: string

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'nuxt-stack-news-'))
})
afterAll(() => rm(root, { recursive: true, force: true }))

/** A folder of its own with these files. */
async function folder(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(root, 'f-'))
  await Promise.all(Object.entries(files).map(([name, text]) => Bun.write(join(dir, name), text)))
  return dir
}

const file = (version: string, body: string, fields = ''): string =>
  `---\nversion: ${version}\ndate: 2026-12-26\ntitle: Запись\n${fields}---\n\n${body}\n`

describe('news files', () => {
  test('the newest first by day and number, not as text; other files are passed by', async () => {
    const dir = await folder({
      'a.md': file('2026.12.26-9', '- a'),
      'b.md': file('2026.12.26-10', '- b'),
      'c.md': file('2026.12.25-11', '- c'),
      '.gitkeep': '',
    })

    const entries = await readNews(dir)

    expect(entries.map(({ version }) => version)).toEqual(['2026.12.26-10', '2026.12.26-9', '2026.12.25-11'])
  })

  test.each([
    [
      'the first item of the list',
      'Вступление.\n\n- Пункт с **жирным**, [ссылкой](/x) и `кодом` &amp; всё\n- второй',
      'Пункт с жирным, ссылкой и кодом & всё',
    ],
    ['without the nested list', '- Главный пункт\n  - вложенный', 'Главный пункт'],
    ['the first sentence without a list', '## Заголовок\n\nПервое <b>предложение</b>. Второе.', 'Первое предложение.'],
    ['a sentence broken over lines', 'Одно длинное\nпредложение! Другое.', 'Одно длинное предложение!'],
  ])('the line of a card without `line` is %s', async (_name, body, line) => {
    const [entry] = await readNews(await folder({ 'a.md': file('2026.12.26-1', body) }))

    expect(entry!.line).toBe(line)
  })

  test('the fields, quoted or not, with CRLF and a byte order mark', async () => {
    const source = file(
      '2026.12.26-1',
      '- a',
      'line: "Свой: с двоеточием"\nto: /claims?tab=1\ntry: Открыть\nfor: admin, sales\nanswers: 17, 4\n',
    )
    const [entry] = await readNews(await folder({ 'a.md': `\uFEFF${source.replaceAll('\n', '\r\n')}` }))

    expect(entry).toMatchObject({
      title: 'Запись',
      line: 'Свой: с двоеточием',
      to: '/claims?tab=1',
      try: 'Открыть',
      for: ['admin', 'sales'],
      answers: [17, 4],
    })
    expect(entry!.html).toContain('<li>a</li>')
  })

  test('HTML in the body stays as it is written, a film among it', async () => {
    const film = '<video controls poster="/films/a.jpg" src="/films/a.mp4"></video>'
    const [entry] = await readNews(await folder({ 'a.md': file('2026.12.26-1', `Первое предложение.\n\n${film}\n`) }))
    expect(entry!.html).toContain(film)
  })

  test.each<[string, string, string]>([
    ['no front matter', '- a', 'нет блока полей'],
    ['no title', '---\nversion: 2026.12.26-1\ndate: 2026-12-26\n---\n- a', 'нет поля «title»'],
    ['a version of another shape', file('2026.12.26', '- a'), 'version «2026.12.26»'],
    [
      'a date that does not exist',
      file('2026.12.26-1', '- a').replace('2026-12-26', '2026-02-30'),
      'date «2026-02-30»',
    ],
    ['a misspelt field', file('2026.12.26-1', '- a', 'answer: 3\n'), 'неизвестное поле «answer»'],
    ['an empty field', file('2026.12.26-1', '- a', 'line:\n'), 'поле «line» пустое'],
    ['an address outside the portal', file('2026.12.26-1', '- a', 'to: //example.com\n'), 'не адрес внутри портала'],
    ['words of a link without an address', file('2026.12.26-1', '- a', 'try: Открыть\n'), '«try» без «to»'],
    ['a number that is no message', file('2026.12.26-1', '- a', 'answers: 3, x\n'), 'answers: «x»'],
    ['no text', file('2026.12.26-1', ''), 'нет текста записи'],
  ])('%s fails the build with the name of the file', async (_name, source, words) => {
    const dir = await folder({ 'broken.md': source })

    const failure = await readNews(dir).catch((error: unknown) => (error as Error).message)

    expect(failure).toContain(join(dir, 'broken.md'))
    expect(failure).toContain(words)
  })

  test('two files of one version fail the build', async () => {
    const dir = await folder({ 'a.md': file('2026.12.26-1', '- a'), 'b.md': file('2026.12.26-1', '- b') })

    await expect(readNews(dir)).rejects.toThrow('version 2026.12.26-1 уже у файла a.md')
  })
})
