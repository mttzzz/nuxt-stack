export default {
  language: 'ru',

  file: (name: string) => `Файл «${name}»`,
  needs: (formats: string) => `не подходит: нужен ${formats}`,
  isEmpty: 'пустой',
  isTooLarge: (maxMb: number) => `больше ${maxMb} МБ`,
  failed: 'не загрузился, попробуйте ещё раз',
  noFacts: 'Не названы имя, размер или тип файла',
  alreadySaved: 'Эти файлы уже сохранены. Обновите страницу, чтобы увидеть, с чем',
  wrongSize: 'Размер файла не тот, на который выдан билет',
  interrupted: 'Загрузка прервана',
}
