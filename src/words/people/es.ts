import type ru from './ru.ts'

export default {
  signInFirst: 'Primero inicie sesión',
  oneself: {
    ban: 'No puede bloquearse a sí mismo',
    remove: 'No puede eliminarse a sí mismo',
    role: 'No puede cambiar su propio rol',
    impersonate: 'No puede entrar como usted mismo',
  },
  ownVisit: 'Usted entró como esta persona. Solo ella puede cambiar su nombre, su foto y sus dispositivos',
  tooMuch: 'No puede dar permisos que usted no tiene',
  ownersEmail: 'Este correo pertenece al propietario del portal',
  alreadyVisiting: 'Ya entró como otra persona. Primero vuelva a su propia cuenta',
  enterOwner: 'No se puede entrar como el propietario del portal',
  changeOwner: 'Solo el propietario del portal puede cambiar su cuenta',
  enterSenior: 'Esta persona tiene permisos que usted no tiene: no puede entrar como ella',
  changeSenior: 'Esta persona tiene permisos que usted no tiene: no puede cambiar su cuenta',
  enterThem: 'No tiene permiso para entrar como esta persona',
  enterBanned: 'Esta persona está bloqueada: no se puede entrar como ella',
  ownerEmailPinned: 'El correo del propietario se define en la configuración del portal. Cámbielo allí',
} satisfies typeof ru
