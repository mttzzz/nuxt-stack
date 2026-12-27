/* A text longer than its field takes is said, not cut: `maxlength` would drop the end of a paste in silence. */
export const excessOf = (typed: string, max: number | undefined): string | undefined =>
  max !== undefined && typed.length > max ? `Слишком длинно: ${typed.length} из ${max}` : undefined
