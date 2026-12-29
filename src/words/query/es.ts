import type ru from './ru.ts'

export default {
  language: 'es-US',
  slow: 'El servidor tarda más de lo normal',
  failed: 'No se pudieron cargar los datos',
  partial: 'Una parte de los datos no se cargó',
  stale: (since) => `Los datos no se están actualizando. Última actualización: ${since}`,
  offline: 'No hay conexión. Los cargaremos cuando vuelva.',
  waiting: 'Seguimos esperando. Puede volver a intentarlo.',
  notEmpty: 'Esto no significa que no haya datos. Seguiremos intentándolo.',
  again: 'Reintentar',
} satisfies typeof ru
