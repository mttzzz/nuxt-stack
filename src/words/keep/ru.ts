export default {
  returned: 'Вернули то, что вы вводили.',
  partly: 'Вернули не всё, что вы вводили: проверьте поля.',
  files: (names: string) => `Файлы выберите заново: ${names}.`,
  /* The form was being sent when the page left. */
  unsure: 'Форма уже отправлялась: проверьте, не сохранилась ли она.',
  outdated: 'Часть полей с тех пор изменили, их не трогали.',
  insist: 'Вернуть мои',
  undo: 'Убрать введённое',
  /* A form that saves by itself has been filled back: the person decides. */
  unsent: 'Мы вернули то, что вы вводили. Проверьте и сохраните.',
}
