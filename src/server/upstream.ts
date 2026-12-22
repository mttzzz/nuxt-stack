/** Вход пресета `bun` из Nitro, с которым сверен `entry.ts`: путь внутри пакета `nitro` и sha256 файла. У потребителя версия
 *  Nitro своя, поэтому сверяет и пакет, и гард потребителя: разошлись — в `entry.ts` может не хватать правки апстрима. */
export const UPSTREAM_BUN_ENTRY = {
  nitroVersion: '3.0.261211-rc',
  path: 'dist/presets/bun/runtime/bun.mjs',
  sha256: '58f6e0f5f8546e3b4d5d1291dc273a314fe2ed87287c468f1f6766e0b04940b8',
} as const
