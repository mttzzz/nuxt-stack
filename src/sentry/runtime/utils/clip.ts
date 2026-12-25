/** Clipping without leaving half a surrogate pair: the Sentry server cannot parse an event with a lone surrogate and loses it entirely. */
export function clip(text: string, limit: number): string {
  return text.length <= limit ? text : text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '')
}
