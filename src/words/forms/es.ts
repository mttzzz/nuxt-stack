import type ru from './ru.ts'

export default {
  disputedShown:
    'Otra persona cambió los mismos campos mientras usted los editaba. El valor nuevo aparece debajo del campo: úselo o guarde otra vez para conservar el suyo.',
  disputed:
    'Otra persona cambió los mismos campos mientras usted los editaba. Guarde otra vez para conservar lo suyo o vuelva a abrir el formulario para ver lo nuevo.',

  blank: 'vacío',
  isTaken: 'El valor nuevo ya está en el campo',
  changed: 'Este campo cambió mientras usted lo editaba',
  theirs: (value) => `Valor nuevo: ${value}`,
  restore: 'Recuperar el mío',
  show: 'Ver el nuevo',
  take: 'Usar este',
} satisfies typeof ru
