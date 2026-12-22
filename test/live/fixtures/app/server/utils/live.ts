import { defineLiveSocket } from '@mttzzz/nuxt-stack/live'

export const live = defineLiveSocket({
  authorize: ({ user }) => ({ channels: ['all', `user:${user.id}`] }),
  onOpen: (peer) => {
    peer.send('hello')
  },
})
