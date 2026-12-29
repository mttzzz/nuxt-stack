import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'

import { Glob } from 'bun'

import { codeLetter } from '../../src/mail/code-letter.ts'
import { inlineWords } from '../../src/words/inline.ts'
import { ourWords } from '../../src/words/ours.ts'
import { spokenFile } from '../../src/words/setup.ts'

const SRC = join(import.meta.dir, '../../src')
const WORDS = join(SRC, 'words')

describe('a portal without the module', () => {
  /* Of what runs on a server nobody downloads a byte. */
  const SERVER = /^(?:better-auth|lists|live|mail|operations|realtime|server|uploads|words)\/|\/server(?:\/|\.ts$)/u
  const files = [...new Glob('**/*.{ts,vue}').scanSync(SRC)].filter((file) => !SERVER.test(file))

  test('the Russian words are in the code itself, nothing of the languages is left in it', async () => {
    const left: string[] = []
    let seen = 0
    for (const file of files) {
      const code = await Bun.file(join(SRC, file)).text()
      if (!/words\/(?:[\w-]+\/)?index\.ts'/u.test(code)) continue
      seen += 1
      const inlined = await inlineWords(code, WORDS)
      for (const [found] of inlined.matchAll(/\bsay\.\w+|\bnowSaid\(|\bHAS_LANGUAGES\b(?!, )/gu))
        left.push(`${file}: ${found}`)
    }
    expect(left).toEqual([])
    expect(seen).toBeGreaterThan(8)
  })

  test('each form of a word is put where it was read', async () => {
    const code = `<script setup lang="ts">
import { nowSaid } from '../words/index.ts'
import { say } from '../words/sign-in/index.ts'
import { other } from './other.ts'

const hint = nowSaid(own ?? other(1))
const failed = say.failed
const label = say.againInHours(Math.ceil(minutes / 60))
</script>

<template>
  <b :title="say.email">{{ say.getCode }}</b>
  <a href="">{{ say.reload }}</a
  >.
</template>
`
    expect(await inlineWords(code, WORDS)).toBe(`<script setup lang="ts">
import { other } from './other.ts'

const hint = own ?? other(1)
const failed = { email: 'Не удалось отправить код', code: 'Не удалось войти' }
const label = \`Ещё раз через \${Math.ceil(minutes / 60)} ч\`
</script>

<template>
  <b title="Электронная почта">Получить код</b>
  <a href="">обновите страницу</a>.
</template>
`)
  })

  test('a word that counts or chooses stays a call', async () => {
    const code =
      "import { say } from '../words/errors/index.ts'\nconst text = say.refusals.BODY_TOO_LARGE({ limitMb })\n"
    expect(await inlineWords(code, WORDS)).toBe(code)
  })
})

describe('a portal with the module', () => {
  const languages = {
    each: {
      de: { language: 'de-DE', ...ourWords('de-DE') },
      mx: { language: 'es-MX', ...ourWords('es-MX') },
    },
    first: 'de',
    cookie: 'i18n_redirected',
  }

  test('a language we do not have is English, and of ours only the listed ones are in the page', async () => {
    const file = await spokenFile('query', languages, true)
    expect(file).toContain(
      'spoken("query", { "de": { ...en, language: "en-US" }, "mx": { ...es, language: "es-MX" } }, "de")',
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
    ['es', 300, 'Válido por 5 minutos, sirve una sola vez.'],
    ['ru', 180, 'Действует 3 минуты, подходит один раз.'],
    ['fr', 300, 'Valid for 5 minutes, works once.'],
  ])('%s, %d s: %s', (language, seconds, words) => {
    expect(said(language, seconds).text).toContain(words)
  })

  test('its language is named to the reader, as a tag and nothing else', () => {
    expect(said('es-MX', 60).html).toContain('<html lang="es-MX">')
    expect(said('fr', 60).html).toContain('<html lang="en-US">')
    expect(said('en-"><script>', 60).html).not.toContain('<script>')
  })
})
