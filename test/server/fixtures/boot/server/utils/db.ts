import { createPostgresClient } from '@mttzzz/nuxt-stack/postgres'

/* Как у проектов: без адреса бросает уже при импорте. Соединение откроет первый запрос, а его здесь нет. */
export const client = createPostgresClient({ applicationName: 'fixture' })
