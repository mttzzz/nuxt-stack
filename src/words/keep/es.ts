import type ru from './ru.ts'

export default {
  unfinished: 'No terminó aquí.',
  unfinishedAbout: (words) => `No terminó: «${words}»`,
  bringBack: 'Recuperar',
  drop: 'Descartar',
  sent: 'Ya había enviado esto. Compruebe si se guardó.',
  sentAbout: (words) => `Ya había enviado: «${words}»`,
  check: 'Compruebe si se guardó.',
  reopen: 'Ábralo de nuevo para recuperar lo que escribió.',
  understood: 'Entendido',
  returned: 'Recuperamos lo que había escrito.',
  partly: 'No se recuperó todo lo que había escrito: revise los campos.',
  missing: (labels) => `Escriba de nuevo: ${labels}.`,
  files: (names) => `Elija de nuevo los archivos: ${names}.`,
  outdated: 'Algunos campos cambiaron desde entonces y no los tocamos.',
  insist: 'Recuperar los míos',
  undo: 'Descartar lo escrito',
  unsent: 'Recuperamos lo que había escrito. Revíselo y guárdelo.',
} satisfies typeof ru
