import type ru from './ru.ts'

export default {
  unfinished: 'No terminó de escribir aquí.',
  unfinishedAbout: (words) => `No terminó de escribir: «${words}»`,
  bringBack: 'Recuperar',
  drop: 'Descartar',
  sent: 'Ya había enviado esto. Compruebe si se guardó.',
  understood: 'Entendido',
  returned: 'Recuperamos lo que había escrito.',
  partly: 'No se recuperó todo lo que había escrito: revise los campos.',
  files: (names) => `Elija de nuevo los archivos: ${names}.`,
  outdated: 'Algunos campos cambiaron desde entonces y no los tocamos.',
  insist: 'Recuperar los míos',
  undo: 'Descartar lo escrito',
  unsent: 'Recuperamos lo que había escrito. Revíselo y guárdelo.',
} satisfies typeof ru
