import type ru from './ru.ts'

export default {
  expand: 'Expandir el menú',
  collapse: 'Contraer el menú',
  light: 'Tema claro',
  dark: 'Tema oscuro',
  visitAs: 'Está viendo como',
  back: 'Volver a mi cuenta',
  exit: 'Cerrar sesión',
  backFailed: 'No se pudo volver',
  exitFailed: 'No se pudo cerrar la sesión',
  tryAgain: 'Inténtelo de nuevo',
  profileOf: (name: string) => `Perfil: ${name}`,
} satisfies typeof ru
