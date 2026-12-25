import { scenarios } from '../scenarios.ts'

/* Сценарии, которые вкладка играет до монтирования: `?early=rejected,logged`. */
export default defineNuxtPlugin(() => {
  const names = new URLSearchParams(location.search).get('early')
  for (const name of names?.split(',') ?? []) void scenarios[name]!()
})
