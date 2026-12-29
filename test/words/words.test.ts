import { describe, expect, test } from 'bun:test'

import { codeLetter } from '../../src/mail/code-letter.ts'
import { ourWords } from '../../src/words/ours.ts'
import { spokenFile } from '../../src/words/setup.ts'

describe('a portal with the module', () => {
  const languages = {
    each: {
      de: { language: 'de-DE', ...ourWords('de-DE') },
      mx: { language: 'es-MX', ...ourWords('es-MX') },
    },
    first: 'de',
    detection: undefined,
  }

  test('the words of a language we do not have are English, its formats are its own, and of ours only the listed ones are in the page', async () => {
    const file = await spokenFile('query', languages, true)
    expect(file).toContain(
      'spoken("query", { "de": { ...en, language: "de-DE" }, "mx": { ...es, language: "es-MX" } }, "de")',
    )
    expect(file).not.toContain('./ru.ts')
  })

  test('the server says all in the default language', async () => {
    expect(await spokenFile('errors', languages, false)).toBe("export { default as say } from './en.ts'")
  })
})

describe('the letter with a code', () => {
  const brand = { name: 'my-app', url: 'https://my-app.example.com', colors: ['#fff', '#eee'] } as const
  const said = (language: string, expiresInSeconds: number) =>
    codeLetter({ code: '012340', brand, language, expiresInSeconds })

  test.each([
    ['en', 60, 'Valid for 1 minute, works once.'],
    ['en-US', 300, 'Valid for 5 minutes, works once.'],
    ['es-MX', 60, 'Válido por 1 minuto, sirve una sola vez.'],
    ['es_MX', 300, 'Válido por 5 minutos, sirve una sola vez.'],
    ['es', 300, 'Válido por 5 minutos, sirve una sola vez.'],
    ['ru', 180, 'Действует 3 минуты, подходит один раз.'],
    ['fr', 300, 'Valid for 5 minutes, works once.'],
  ])('%s, %d s: %s', (language, seconds, words) => {
    expect(said(language, seconds).text).toContain(words)
  })

  test('its language is named to the reader, as a tag and nothing else', () => {
    expect(said('es-MX', 60).html).toContain('<html lang="es-MX">')
    expect(said('es_MX', 60).html).toContain('<html lang="es-MX">')
    /* An English text is not to be read out as French. */
    expect(said('fr', 60).html).toContain('<html lang="en">')
    expect(said('en-"><script>', 60).html).not.toContain('<script>')
  })
})
