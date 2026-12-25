import { scenarios } from '../scenarios.ts'

/* Scenarios the tab plays before mounting: `?early=rejected,logged`. */
export default defineNuxtPlugin(() => {
  const names = new URLSearchParams(location.search).get('early')
  for (const name of names?.split(',') ?? []) void scenarios[name]!()
})
