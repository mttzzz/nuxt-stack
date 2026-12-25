import { describe, expect, test } from 'bun:test'

import { clipHtml } from '../../src/telegram/html.ts'

/* Length as Telegram counts it: after parsing the markup. Our own, not the module's: we are testing its limit. */
const visibleLength = (html: string): number =>
  html.replaceAll(/<\/?[a-z](?:[^<>"]|"[^"]*")*>/giu, '').replaceAll(/&(?:lt|gt|amp|quot|#x?[\da-f]+);/giu, 'x').length

describe('clipHtml: предел 4096 знаков после разбора', () => {
  test.each<[string, string]>([
    ['сущности — по одному знаку', '&amp;'.repeat(4_096)],
    ['теги не в счёт', `${'<b>x</b>'.repeat(2_000)}${'y'.repeat(2_096)}`],
    ['ровно предел с вложенными тегами', `<pre><code class="language-ts">${'x'.repeat(4_096)}</code></pre>`],
    ['числовые сущности', '&#x41;&#66;'.repeat(2_048)],
    ['не HTML-сущности Telegram буквальны, но влезают', '&nbsp;'.repeat(682)],
  ])('не трогает: %s', (_name, html) => {
    expect(clipHtml(html)).toBe(html)
  })

  test('на знак длиннее предела — многоточие вместо двух последних', () => {
    expect(clipHtml('x'.repeat(4_097))).toBe(`${'x'.repeat(4_095)}…`)
  })

  test('незнакомая сущность считается как текст', () => {
    expect(visibleLength(clipHtml('&nbsp;'.repeat(700)))).toBeLessThanOrEqual(4_096)
    expect(clipHtml('&nbsp;'.repeat(700))).not.toBe('&nbsp;'.repeat(700))
  })

  test('открытые теги закрываются в обратном порядке', () => {
    const html = `<b>заголовок</b>\n<pre><code class="language-json">${'x'.repeat(5_000)}</code></pre>`

    const clipped = clipHtml(html)

    expect(clipped.startsWith('<b>заголовок</b>\n<pre><code class="language-json">xxx')).toBe(true)
    expect(clipped.endsWith('x…</code></pre>')).toBe(true)
    expect(visibleLength(clipped)).toBe(4_096)
  })

  test('`>` внутри значения атрибута тег не заканчивает', () => {
    const link = '<a href="https://example.com/?q=a>b">'

    const clipped = clipHtml(`${link}${'x'.repeat(5_000)}</a>`)

    expect(clipped).toBe(`${link}${'x'.repeat(4_095)}…</a>`)
  })

  test('сущность на границе не разрывается', () => {
    const clipped = clipHtml(`${'x'.repeat(4_094)}&amp;&amp;&amp;`)

    expect(clipped).toBe(`${'x'.repeat(4_094)}&amp;…`)
  })

  test('суррогатная пара на границе не разрывается', () => {
    const clipped = clipHtml(`${'x'.repeat(4_094)}😀😀`)

    expect(clipped).toBe(`${'x'.repeat(4_094)}…`)
    expect(clipped.isWellFormed()).toBe(true)
  })

  test('обрезанный по большой разметке текст остаётся в пределе и со всеми тегами', () => {
    const clipped = clipHtml('<i>&lt;a&gt; </i>'.repeat(3_000))

    expect(visibleLength(clipped)).toBeLessThanOrEqual(4_096)
    expect(clipped.match(/<i>/gu)).toHaveLength(clipped.match(/<\/i>/gu)?.length ?? 0)
    expect(clipped.endsWith('…</i>')).toBe(true)
  })
})
