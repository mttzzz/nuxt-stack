export default {
  /* The server asks to refresh the data, but the form has already refreshed it: the user only has to decide whose version to keep. */
  disputedShown:
    'Пока вы правили, кто-то изменил те же поля. Новый вариант показан под полем: возьмите его или сохраните ещё раз, чтобы оставить свой.',
  /* The same, when the project has nowhere to show the new version: there is no `forms/dispute.vue` under the field. */
  disputed:
    'Пока вы правили, кто-то изменил те же поля. Сохраните ещё раз, чтобы оставить свой вариант, или откройте форму заново, чтобы увидеть новый.',

  blank: 'пусто',
  isTaken: 'Подставлен новый вариант',
  changed: 'Это поле изменили, пока вы правили',
  theirs: (value: string) => `Новый вариант: ${value}`,
  restore: 'Вернуть мой',
  show: 'Показать новый',
  take: 'Взять',
}
