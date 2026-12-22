/* Библиотека, которую сборщик оставляет снаружи, как `sharp`. Она исполняется раньше кода проекта, и падение в ней ловит только init Sentry,
   стоящий в `index.mjs` первым импортом. */
export function crashAt(stage) {
  if (process.env.CRASH === stage) throw new RangeError(`crash at ${stage}`)
}

crashAt('library')
