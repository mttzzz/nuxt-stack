import type ru from './ru.ts'

export default {
  language: 'es-US',

  file: (name) => `El archivo «${name}»`,
  needs: (formats) => `no sirve aquí. Se permite: ${formats}`,
  isEmpty: 'está vacío',
  isTooLarge: (maxMb) => `pesa más de ${maxMb} MB`,
  failed: 'no se subió. Inténtelo de nuevo',
  noFacts: 'Falta el nombre, el tamaño o el tipo del archivo',
  alreadySaved: 'Estos archivos ya se guardaron. Actualice la página para ver dónde',
  wrongSize: 'El tamaño del archivo no es el que se anunció',
  interrupted: 'La carga se interrumpió',
} satisfies typeof ru
