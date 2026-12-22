# Изменения

## 1.1.0

- Права и сессия: `/access`, `/access/server`, `/access/client`, `/test/access` и настройка `stack.access`. Заменяют `nuxt-authorization`.
- `/better-auth`: `rethrowSessionReadFailure` — сбой базы в `customSession` отвечает 503, а не пустым 500.
- Sentry: в браузере намеренный 4xx из `createError` и отказы API о сессии больше не уходят сами, только через логгер; на сервере — 503
  `SESSION_UNAVAILABLE`. Туннель узнаёт пользователя из сессии сам.

## 1.0.0

Первый выпуск. Заменяет `@mttzzz/nuxt-sentry`, `@mttzzz/nuxt-stale-deploy-guard`, `@mttzzz/nuxt-mailer` и `@mttzzz/nuxt-claude-infra`.
