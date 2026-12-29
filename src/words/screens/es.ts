import type ru from './ru.ts'

export default {
  start: {
    label: 'Cargando',
    slow: 'La página tarda más de lo normal. Espere o <a href="">actualícela</a>.',
  },
  deadLoad: {
    loading: 'Cargando la página…',
    failed: 'La página no se cargó',
    check: 'Revise su conexión a internet y toque «Actualizar».',
    reload: 'Actualizar',
  },
  oldBrowser: {
    ios: 'Esta versión de iOS es muy antigua',
    browser: 'Este navegador es muy antiguo',
    updateIos:
      'Necesita iOS 16.4 o posterior: Configuración → General → Actualización de software. Otro navegador en este dispositivo no ayudará.',
    noUpdate: 'Si no hay una actualización disponible, copie el enlace y ábralo en una computadora.',
    updateBrowser: 'Actualice el navegador o abra este enlace en otro.',
    address: 'Dirección de la página',
    copy: 'Copiar el enlace',
    copied: 'Enlace copiado',
    notCopied: 'No se pudo copiar. Seleccione la dirección a mano',
  },
} satisfies typeof ru
