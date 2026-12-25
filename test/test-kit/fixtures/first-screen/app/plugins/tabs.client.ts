/* О входе вкладки рассказывают друг другу, и соседняя перезагружается. */
export default defineNuxtPlugin(() => {
  const channel = new BroadcastChannel('auth')
  channel.addEventListener('message', () => location.reload())
  setInterval(() => channel.postMessage('вошли'), 200)
})
