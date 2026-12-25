import { defineHandler, HTTPError } from 'nitro/h3'

export default defineHandler((event) => {
  const { id = '' } = event.context.params ?? {}
  if (id === 'missing') throw new HTTPError({ status: 404 })
  /* Имя пишет клиент: в описание страницы оно уходит без экранирования. */
  return { name: id === 'tag' ? 'ООО <script> & Ко' : `Карточка ${id}` }
})
