# Белорусские рубли

У рубля есть графический знак, он действует с 4 февраля 2026 года. Его код U+20C5 войдёт в Unicode 19, и пока системные шрифты рисуют вместо него
пустой квадрат. Поэтому в тексте остаётся «BYN», а знак рисует свой шрифт на 1,2 КБ.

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

- `formatByn` принимает число и `numeric` из Postgres: «1 500,50 BYN», целое — без копеек, `null` — «—».
- **Класс — на элемент с суммой, а не на абзац:** латинские `B`, `Y` и `N` в нём рисует тот же шрифт. Где валют несколько, ставьте его только
  рублям: `:class="{ byn: code === 'BYN' }"`.
- Остальное рисует `--font-sans`. Без Tailwind задайте эту переменную сами.
- Разрядку (`tracking-*`) класс снимает: с ней вместо знака видны буквы.
- Письма, PDF, Excel, Telegram, `<title>` и `placeholder` шрифта не видят: там остаётся «BYN».
