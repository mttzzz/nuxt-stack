import { defineWebSocketHandler } from 'nitro'

export default defineWebSocketHandler({
  upgrade(request) {
    if (new URL(request.url).searchParams.has('stranger')) return new Response('кто вы?', { status: 401 })
  },
  message(peer, message) {
    peer.send(`echo ${message.text()}`)
  },
})
