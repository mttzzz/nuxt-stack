/* The screens before the app starts: the build puts them into the page (src/deploy-guard/inline/words.ts), no code of a tab imports them. */
export default {
  start: {
    label: 'Загрузка',
    slow: 'Загрузка идёт дольше обычного. Подождите или <a href="">обновите страницу</a>.',
  },
  deadLoad: {
    loading: 'Загружаем страницу…',
    failed: 'Страница не загрузилась',
    check: 'Проверьте подключение к интернету и нажмите «Обновить».',
    reload: 'Обновить',
  },
  oldBrowser: {
    ios: 'Версия iOS устарела',
    browser: 'Браузер устарел',
    updateIos:
      'Нужна iOS 16.4 или новее: Настройки → Основные → Обновление ПО. Другой браузер на этом устройстве не поможет.',
    noUpdate: 'Если обновление недоступно, скопируйте ссылку и откройте её на компьютере.',
    updateBrowser: 'Обновите браузер или откройте эту ссылку в другом браузере.',
    address: 'Адрес страницы',
    copy: 'Скопировать ссылку',
    copied: 'Ссылка скопирована',
    notCopied: 'Не удалось скопировать — выделите адрес вручную',
  },
}
