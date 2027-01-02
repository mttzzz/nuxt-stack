export default {
  unfinished: 'Вы не закончили здесь.',
  unfinishedAbout: (words: string) => `Вы не закончили: «${words}»`,
  bringBack: 'Вернуть',
  drop: 'Убрать',
  /* No answer has come: for a payment this is the only guard against a second one. */
  sent: 'Вы уже отправляли это. Проверьте, не записалось ли.',
  /* The same where the form is not in sight. */
  sentAbout: (words: string) => `Вы уже отправляли: «${words}»`,
  check: 'Проверьте, не записалось ли.',
  reopen: 'Откройте снова, и введённое можно будет вернуть.',
  understood: 'Понятно',
  returned: 'Вернули то, что вы вводили.',
  partly: 'Вернулось не всё, что вы вводили: проверьте поля.',
  missing: (labels: string) => `Введите заново: ${labels}.`,
  files: (names: string) => `Файлы выберите заново: ${names}.`,
  outdated: 'Часть полей с тех пор изменили, их не трогали.',
  insist: 'Вернуть мои',
  undo: 'Убрать введённое',
  /* A form that saves by itself has been filled back: the person decides. */
  unsent: 'Мы вернули то, что вы вводили. Проверьте и сохраните.',
}
