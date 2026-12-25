/* Portal code that on the server throws or waits for something that will not be there. */
export default defineNuxtPlugin(async () => {
  const { trouble } = useRuntimeConfig()
  if (trouble === 'throw') throw new TypeError('document is not defined')
  if (trouble === 'slow') await new Promise((resolve) => setTimeout(resolve, 3_000))
  /* A page that takes long to draw and never gives way meanwhile. */
  if (trouble === 'busy') {
    const end = performance.now() + 300
    while (performance.now() < end);
  }
})
