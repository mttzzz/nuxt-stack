/* Tabs tell each other about a login, and the neighboring one reloads. */
export default defineNuxtPlugin(() => {
  const channel = new BroadcastChannel('auth')
  channel.addEventListener('message', () => location.reload())
  setInterval(() => channel.postMessage('вошли'), 200)
})
