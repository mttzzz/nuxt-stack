import { defineHandler } from 'nitro'

import { createAppError } from '../../../errors/server.ts'

/* Без этой ручки на неизвестный путь отвечает рендерер: старая вкладка вместо данных получает HTML с кодом 200, а чужой вебхук с опечаткой
   в адресе — «успех». `defineHandler` из `nitro`: обёртка `nuxt/server` копит тело, а сюда может прийти загрузка любого размера. */
export default defineHandler(() => {
  throw createAppError({
    statusCode: 404,
    /* Читают двое: человек со старой вкладкой и программист чужой системы, ошибшийся адресом. */
    message: 'Такого адреса или метода нет. Если страница открыта давно, обновите её',
    code: 'ROUTE_NOT_FOUND',
  })
})
