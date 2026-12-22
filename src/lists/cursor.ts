/* КУРСОР: base64url(JSON({ k, o, s, t, v })). Порядок ключей — часть формата: курсор читает и другой сервис, и сравнивают их строками.
   `k` — сортировка, `o` — порядок, `s` — значение колонки у последней строки, `t` — её id (у `offset` — смещение), `v` — версия. */

export type SortOrder = 'asc' | 'desc'

export interface CursorV1 {
  k: string
  o: SortOrder
  s: string | number | boolean | null
  t: string
  v: 1
}

export function encodeCursor({ k, o, s, t }: Omit<CursorV1, 'v'> & { v?: 1 }): string {
  return Buffer.from(JSON.stringify({ k, o, s, t, v: 1 })).toString('base64url')
}

/** `null` — курсора нет: чужой, битый, старой версии или другой сортировки. Это не ошибка, а первая страница. */
export function decodeCursor(raw: string | undefined, sortBy: string, sortOrder: SortOrder): CursorV1 | null {
  if (!raw) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString())
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  if (!('v' in parsed && 'k' in parsed && 'o' in parsed && 's' in parsed && 't' in parsed)) return null
  const { v, k, o, s, t } = parsed
  if (v !== 1 || k !== sortBy || o !== sortOrder || typeof t !== 'string' || t === '') return null
  if (s !== null && typeof s !== 'string' && typeof s !== 'number' && typeof s !== 'boolean') return null
  return { k: sortBy, o: sortOrder, s, t, v: 1 }
}
