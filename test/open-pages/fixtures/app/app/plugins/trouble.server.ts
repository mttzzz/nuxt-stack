/* Код портала, который на сервере падает или ждёт того, чего там не будет. */
export default defineNuxtPlugin(async () => {
  const { trouble } = useRuntimeConfig()
  if (trouble === 'throw') throw new TypeError('document is not defined')
  if (trouble === 'slow') await new Promise((resolve) => setTimeout(resolve, 3_000))
})
