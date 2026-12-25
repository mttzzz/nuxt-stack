/* Error tracker. The tracker itself arrives at idle time, but it sends reports immediately, and nobody waits for a response to them. It takes
   `fetch` from an empty frame: on the page it may be replaced. */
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
