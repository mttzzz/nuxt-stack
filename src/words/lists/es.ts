import type ru from './ru.ts'

export default {
  badDate: 'La fecha del filtro debe tener la forma AAAA-MM-DD',
  badFilters: 'Los parámetros del filtro no son válidos',
  badParameter: (name) => `El parámetro «${name}» no es válido`,
  repeated: (name) => `El parámetro «${name}» aparece más de una vez`,
  badValue: (value) => `Este valor no se permite: ${value}`,
  notInteger: 'Debe ser un número entero',
  badDay: 'La fecha debe tener la forma AAAA-MM-DD',
} satisfies typeof ru
