/** Обрезка без половины суррогатной пары: событие с одиноким суррогатом сервер Sentry не разбирает и теряет целиком. */
export function clip(text: string, limit: number): string {
  return text.length <= limit ? text : text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '')
}
