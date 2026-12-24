/* Типы Nitro 3 в хуках и настройках Nuxt (`nitro:init`, `nuxt.options.nitro`). Нужны только проверке самого пакета: у потребителя их
   подключает его `.nuxt`. */
/// <reference types="@nuxt/nitro-v3-server/augments" />

/* Компоненты, которые пакет берёт из `#components` в `.ts`: сам модуль есть только в сборке проекта. */
declare module '#components' {
  import type { Component } from 'vue'

  export const UButton: Component
}
