import { defineHandler, HTTPError } from 'nitro/h3'

export default defineHandler((event) => {
  const { id = '' } = event.context.params ?? {}
  if (id === 'missing') throw new HTTPError({ status: 404 })
  /* The client writes the name: it goes into the page description unescaped. */
  return { name: id === 'tag' ? 'ООО <script> & Ко' : `Карточка ${id}` }
})
