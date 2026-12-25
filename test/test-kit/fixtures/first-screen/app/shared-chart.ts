import chart from 'weight:chart:30'

export default defineNuxtPlugin(() => {
  Object.assign(globalThis, { chart })
})
