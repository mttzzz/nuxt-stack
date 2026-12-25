# Belarusian rubles

The ruble has a graphic sign, in effect since February 4, 2026. Its code U+20C5 will enter Unicode 19, and until then system fonts draw an
empty square in its place. So the text keeps "BYN", and the sign is drawn by our own 1.2 KB font.

```ts
// nuxt.config.ts
export default defineNuxtConfig({ css: ['~/assets/css/main.css', '@mttzzz/nuxt-stack/money/byn.css'] })
```

```vue
<script setup lang="ts">
import { formatByn } from '@mttzzz/nuxt-stack/money'
</script>

<template>
  <span class="byn">{{ formatByn('1500.50') }}</span>
</template>
```

- `formatByn` accepts a number and a `numeric` from Postgres: «1 500,50 BYN», a whole amount comes without kopecks, `null` gives «—».
- If rubles are on one page only, include the style in its component, and the first screen gets no heavier:
  `<style src="@mttzzz/nuxt-stack/money/byn.css"></style>`.
- **Put the class on the element with the amount, not on the paragraph:** the same font draws the Latin `B`, `Y` and `N` in it. Where there are several currencies, set it only
  for rubles: `:class="{ byn: code === 'BYN' }"`.
- Do not set the class on third-party text (a bank's response, a payer's name, a code from an SMS): the Latin letters there are its own.
- A currency in a separate element with an `ml-*` margin is copied joined together, «8 243,00BYN». Instead of the margin, use a non-breaking space inside `<span class="byn">`.
- Everything else is drawn by `--font-sans`. Without Tailwind, set this variable yourself.
- A monospaced amount (`font-mono`) stays monospaced.
- A bold sign smaller than 13 px on an ordinary screen blurs into a blot: use the regular weight there.
- The class removes letter spacing (`tracking-*`): with it, the letters show instead of the sign.
- Emails, PDF, Excel, Telegram, `<title>` and `placeholder` do not see the font: "BYN" stays there.
- On-screen check: a `Range` over the three letters "BYN" is narrower than one font size, and without the sign it is twice as wide.
- **Unovis charts:** the library itself sets the font of the axis labels, and a class on the chart does not change them. You need your own line:
  `.unovis-xy-container.byn { --vis-axis-font-family: 'BYN', var(--vis-font-family) }`. The chart tooltip is ready-made HTML, put
  `<span class="byn">` into it. A left margin calculated from the text «… BYN» will come out wider than needed: the sign is narrower than three letters.
- **Axis label on iPhone:** Safari draws one sign but leaves room for three letters, and a right-aligned number loses its beginning: «250 000» → «0 000».
  In `tick-format`, put the character `\u20C5` itself instead of "BYN": the font has it. Headless WebKit does not show this.
- A currency on a separate line under the amount becomes a lone sign after the replacement. Put it on the same line as the number.
