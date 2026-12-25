/** The entry of the Nitro `bun` preset that `entry.ts` was checked against: the path inside the `nitro`
 *  package and the file's sha256. A consumer has its own Nitro version, so both the package and the
 *  consumer's guard check it: if they differ, `entry.ts` may lack an upstream fix. */
export const UPSTREAM_BUN_ENTRY = {
  nitroVersion: '3.0.261221-rc',
  path: 'dist/presets/bun/runtime/bun.mjs',
  sha256: '58f6e0f5f8546e3b4d5d1291dc273a314fe2ed87287c468f1f6766e0b04940b8',
} as const
