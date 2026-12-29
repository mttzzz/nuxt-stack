import type ru from './ru.ts'

export default {
  kinds: {
    network: 'Sin conexión. Inténtelo de nuevo',
    timeout: 'El servidor no responde. Inténtelo de nuevo',
    unavailable: 'El servicio no está disponible. Inténtelo de nuevo en un minuto',
    unauthorized: 'Su sesión terminó. Inicie sesión de nuevo',
  },
  unknownOutcome: 'Se perdió la conexión. No sabemos si la acción se completó: revise antes de repetirla',
  timedOut: 'El servidor no respondió a tiempo',

  signInFirst: 'Primero inicie sesión',
  notAllowed: 'No tiene permiso para hacer esto',
  invalid: 'Hay datos incorrectos',
  internal: 'Ocurrió un error en el servidor. Inténtelo más tarde.',
  exists: 'Este registro ya existe',
  badCharacter: 'La solicitud contiene un carácter no permitido',

  refusals: {
    ACCOUNT_BANNED: 'Su cuenta está bloqueada',
    SESSION_UNAVAILABLE: 'El servicio no está disponible por el momento. Inténtelo de nuevo en un minuto',
    ROUTE_NOT_FOUND: 'Esa dirección o ese método no existe. Si la página lleva mucho tiempo abierta, actualícela',
    BODY_TOO_LARGE: ({ limitMb }) =>
      limitMb === undefined
        ? 'La solicitud es demasiado grande'
        : `La solicitud es demasiado grande: el servidor acepta hasta ${limitMb} MB`,
    STALE_RECORD: 'Otra persona modificó este registro. Actualice los datos e inténtelo de nuevo.',
    OPERATION_KEY_INVALID: 'La clave de la operación no es válida',
    OPERATION_RUNNING: 'Esta acción todavía está en curso. Espere',
    OPERATION_UNKNOWN: 'No sabemos si la acción se completó: revise antes de repetirla',
    OPERATION_KEY_REUSED: 'Ya se enviaron otros datos con esta clave',
    OPERATION_DONE: 'Esta acción ya se completó',
    LIVE_UNAVAILABLE: 'Las actualizaciones en vivo no están disponibles en este momento',
    RIGHTS_CHANGING: 'Los permisos se están modificando en este momento. Inténtelo de nuevo',
    READ_TOO_SLOW: 'Los datos tardan demasiado en cargarse. Inténtelo de nuevo',
    STORAGE_UNAVAILABLE: 'El almacenamiento de archivos no está disponible por el momento. Inténtelo de nuevo',
  },
} satisfies typeof ru
