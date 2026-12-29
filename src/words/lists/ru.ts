/* Said by the server alone. A person in a tab hears `refusals` of ../tables. */
export default {
  badDate: 'Дата фильтра — в виде ГГГГ-ММ-ДД',
  badFilters: 'Некорректные параметры фильтра',
  badParameter: (name: string) => `Некорректный параметр «${name}»`,
  repeated: (name: string) => `Параметр «${name}» указан несколько раз`,
  badValue: (value: string) => `Недопустимое значение: ${value}`,
  notInteger: 'Ожидается целое число',
  badDay: 'Дата — в виде ГГГГ-ММ-ДД',
}
