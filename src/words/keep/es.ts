import type ru from './ru.ts'

export default {
  returned: 'Recuperamos lo que había escrito.',
  partly: 'Recuperamos solo una parte de lo que había escrito: revise los campos.',
  files: (names) => `Elija de nuevo los archivos: ${names}.`,
  unsure: 'El formulario ya se estaba enviando: compruebe si se guardó.',
  outdated: 'Algunos campos cambiaron desde entonces y no los tocamos.',
  insist: 'Recuperar los míos',
  undo: 'Descartar lo escrito',
  unsent: 'Recuperamos lo que había escrito. Revíselo y guárdelo.',
} satisfies typeof ru
