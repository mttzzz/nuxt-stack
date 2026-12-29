import type ru from './ru.ts'

export default {
  badDate: 'A filter date must look like YYYY-MM-DD',
  badFilters: 'The filter parameters are not valid',
  badParameter: (name) => `The parameter “${name}” is not valid`,
  repeated: (name) => `The parameter “${name}” is given more than once`,
  badValue: (value) => `This value is not allowed: ${value}`,
  notInteger: 'Must be a whole number',
  badDay: 'A date must look like YYYY-MM-DD',
} satisfies typeof ru
