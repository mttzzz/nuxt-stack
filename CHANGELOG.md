# Изменения

## 1.2.0

- Sentry и журнал: токен бота Telegram, строка запуска Mini App (`tgWebAppData`), подпись `initData` и Telegram Login и query запросов наружу
  больше не попадают ни в события, ни в строки серверного `createLogger`. Фрагмент адреса страницы браузер не отправляет вовсе.

## 1.1.0

- Права и сессия: `/access`, `/access/server`, `/access/client`, `/test/access` и настройка `stack.access`. Заменяют `nuxt-authorization`.
- `/better-auth`: `rethrowSessionReadFailure` — сбой базы в `customSession` отвечает 503, а не пустым 500.
- Sentry: в браузере намеренный 4xx из `createError` и отказы API о сессии больше не уходят сами, только через логгер; на сервере — 503
  `SESSION_UNAVAILABLE`. Туннель узнаёт пользователя из сессии сам.
- `ignoreNetworkErrors` глушит и обрыв сети через `$fetch` («<no response> Failed to fetch»). Истёкший срок и отмена остаются событиями.
- `stack.deployGuard.oldChunksFrom` — для проектов без CDN: файлы прошлых сборок, которых нет в образе, сервер отдаёт из публичного бакета,
  куда выкатка публикует чанки. Вкладка, открытая до выкатки, работает дальше без перезагрузки.
- Гард `oldChunks`: у проекта есть либо CDN, либо `oldChunksFrom` с публикацией в тот же бакет. Проект без того и другого после обновления
  покраснеет: задайте `oldChunksFrom` или `oldChunks: { skip: 'причина' }`.
- `laneContract: { telegram: { NUXT_TELEGRAM_TOKEN: 'причина' } }` — токен бота оставлен дорожке намеренно.

## 1.0.0

Первый выпуск. Заменяет `@mttzzz/nuxt-sentry`, `@mttzzz/nuxt-stale-deploy-guard`, `@mttzzz/nuxt-mailer` и `@mttzzz/nuxt-claude-infra`.
