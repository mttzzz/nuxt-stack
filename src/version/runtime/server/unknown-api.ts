import { defineHandler } from 'nitro'

import { createAppError } from '../../../errors/server.ts'

/* Без этой ручки на неизвестный путь отвечает рендерер: старая вкладка вместо данных получает HTML с кодом 200, а чужой вебхук с опечаткой
   в адресе — «успех». `defineHandler` из `nitro`: обёртка `nuxt/server` копит тело, а сюда может прийти загрузка любого размера. */
export default defineHandler(() => {
  throw createAppError({ statusCode: 404, message: 'Адрес не найден: обновите страницу', code: 'ROUTE_NOT_FOUND' })
})
