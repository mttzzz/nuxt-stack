export default {
  unfinished: 'Вы не закончили вводить здесь.',
  unfinishedAbout: (words: string) => `Вы не закончили вводить: «${words}»`,
  bringBack: 'Вернуть',
  drop: 'Убрать',
  /* No answer has come: for a payment this is the only guard against a second one. */
  sent: 'Вы уже отправляли это. Проверьте, не записалось ли.',
  understood: 'Понятно',
  returned: 'Вернули то, что вы вводили.',
  partly: 'Вернулось не всё, что вы вводили: проверьте поля.',
  files: (names: string) => `Файлы выберите заново: ${names}.`,
  outdated: 'Часть полей с тех пор изменили, их не трогали.',
  insist: 'Вернуть мои',
  undo: 'Убрать введённое',
  /* A form that saves by itself has been filled back: the person decides. */
  unsent: 'Мы вернули то, что вы вводили. Проверьте и сохраните.',
}
