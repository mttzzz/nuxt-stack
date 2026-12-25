/* Трекер ошибок. Сам он приезжает в простое, а отчёты шлёт сразу, и ответа на них никто не ждёт. `fetch` берёт из пустого фрейма: на странице
   тот бывает подменён. */
export default defineNuxtPlugin(() => {
  onNuxtReady(async () => {
    Object.assign(globalThis, { tracker: await import('weight:tracker:20') })
  })
  const frame = document.createElement('iframe')
  document.head.append(frame)
  const send = frame.contentWindow!.fetch.bind(window)
  frame.remove()
  void send('/api/reports', { method: 'POST', body: '{}', keepalive: true })
  navigator.sendBeacon('/api/reports', '{}')
})
