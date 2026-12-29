import type ru from './ru.ts'

export default {
  email: 'Correo electrónico',
  getCode: 'Obtener un código',
  sentTo: (address) => `Enviamos un código a ${address}`,
  codeHint: '¿No le llegó? Revise la carpeta de spam',
  signIn: 'Iniciar sesión',
  otherEmail: 'Usar otro correo',
  sendAgain: 'Enviar de nuevo',
  againInSeconds: (seconds) => `Podrá reenviarlo en ${seconds} s`,
  againInMinutes: (minutes) => `Podrá reenviarlo en ${minutes} min`,
  againInHours: (hours) => `Podrá reenviarlo en ${hours} h`,
  slow: 'La página tarda más de lo normal. Espere o',
  reload: 'actualícela',

  failed: { email: 'No se pudo enviar el código', code: 'No se pudo iniciar sesión' },
  tooOften: 'Demasiadas solicitudes. Inténtelo más tarde',
  codes: {
    INVALID_EMAIL: 'Revise la dirección de correo: tiene un error',
    INVALID_OTP: 'Código incorrecto',
    OTP_EXPIRED: 'El código venció. Pida uno nuevo',
    TOO_MANY_ATTEMPTS: 'Demasiados intentos. Pida un código nuevo',
    BANNED_USER: 'Este usuario está desactivado',
  },
  refusals: {
    CODE_QUOTA_EXCEEDED: 'Se pidieron demasiados códigos para esta dirección. Inténtelo más tarde',
    EMAIL_NOT_ALLOWED: 'Este correo no está registrado. Revise si hay un error o pida acceso al administrador',
  },
} satisfies typeof ru
