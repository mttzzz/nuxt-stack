# Открытые страницы, которые рисует сервер

Приложение за входом — SPA: гостю приходит пустая страница, и вход или карточку по ссылке рисует JavaScript, когда доедет. `stack.openPages` называет страницы,
которые приходят готовым HTML; остальные адреса отвечают как прежде.

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@nuxt/ui', '@mttzzz/nuxt-stack'],
  ssr: false,
  stack: {
    access: true,
    openPages: { '/auth/signin': 'form', '/cards/**': 'document' },
  },
})
```

`ssr: false` остаётся: рисуются только адреса из списка. Рисует их работающий сервер, а не сборка: окружения ей не нужно, адрес CDN и публичные настройки — те, с которыми
сервер запущен. The setting adds about 1.5 KB (brotli) of hydration code to every page of the app.

Before you turn it on, set the language of the page, `app.head.htmlAttrs.lang`: `formPage` and `documentPage` fail a page without `<html lang>`.

## `'form'` — форма в HTML, приложение запускается поверх

For the sign-in page. A guest sees the form at once and can just type, without a click: the drawn field has `autofocus`, and `SignInForm` from `/sign-in/form` keeps what was
typed or filled in by a password manager before the app started. The address is exact, without `*`.

- **One page for all guests.** It is drawn when the first one comes and lives as long as the process, and holds nothing of anyone: no cookie, no header, no host name. It
  goes out for the address itself, with `?redirect=`, and with what counters add to a link (`utm_*`, `fbclid`, `gclid`, `yclid`, `ysclid`, `msclkid`).
- **A signed OAuth connection (`?sig=…`) is drawn for its request**, so that the page can say who is asking: at most four at once, the rest get the shell.
- **Any other parameter gets the shell**, as without `openPages`: the package does not guess whether your page reads it, and never shows a page drawn without it. So does a
  load tried again after a failure (`?sdg-retry=`).
- **Не нарисовалась — приходит прежняя оболочка, и форму рисует приложение.** Так при ошибке, при странице без поля ввода и если первая отрисовка дольше секунды. Ошибка —
  одной записью `[open-pages]` в Sentry, следующая попытка через минуту. В dev ошибка видна как обычно.
- У кого есть cookie сессии, тот тоже получает оболочку: вошедшего приложение сразу уводит, куда он шёл.
- **`app.vue`, middleware and plugins without `.client` run on the server for this page, and nothing there is ever released.** There is no `window`, `document` or
  `localStorage`, and Vue's server renderer runs neither `onUnmounted` nor `onScopeDispose`: subscribe to whatever outlives a request (a bus, a store, a timer of a
  module) in `onMounted` or under `import.meta.client`. `useSession()` of Better Auth subscribes to nothing there. A `'document'` page runs all this on every request.
- **A notice that a global middleware raises before the app has started is a hydration mismatch**: the drawn HTML does not have it. Raise it in `onNuxtReady`.
- **A hydrated app has no `data-v-app`**: a test or a tool waits for something of the page itself.
- Тему HTML не знает: класс на `<html>` ставит скрипт `@nuxtjs/color-mode` до первого кадра. Логотип для тёмной темы выбирайте классами `dark:`, а не `useColorMode()`.

### Гость на закрытой странице

Если в списке есть `/auth/signin` и включён `stack.access`, гостя с закрытой страницы сервер сам ведёт на вход, с тем же `?redirect=`, что пишет `signInRedirect`: приложение
ради этого больше не качается.

- Гость — это открытие страницы (`Accept: text/html`, a test has to send it) без cookie `….session_token`; приставка имени любая. С истёкшей сессией всё как прежде: решает приложение.
- Открытые страницы — `definePageMeta({ access: 'public' })` и `stack.access.publicPages`. **Страница, которую открывает условие в вашем middleware
  (`signInRedirect(to, { required })`), для сервера закрыта: поставьте ей `access: 'public'`.** Само значение — строкой, а не выражением.
- Ручки, файлы, вебхуки и адреса без страницы не затронуты.
- The fragment of `/users#section` never reaches the server and is lost on the way through sign-in.

## `'document'` — готовый HTML без единого скрипта

Для страницы, которую открывают по ссылке из мессенджера: читается в любом браузере и любой сети, при любом сбое скриптов. Страницы — обычные, в `app/pages`; ссылка на неё из
приложения открывается полной загрузкой.

- **Скрипта на странице нет ни одного, кроме помеченного `data-stack-keep`:** ни приложения, ни модулей, ни пакета, ни дописанного вашим плагином. Вместе с ними уходят
  предзагрузка скриптов и манифест. Заголовок, `<meta>`, значки и стили остаются.

  ```ts
  useHead({ script: [{ innerHTML: GALLERY, tagPosition: 'bodyClose', 'data-stack-keep': 'gallery' }] })
  ```

- Стили всего приложения странице не нужны — пометьте `data-stack-keep` свой `<style>`: остальные стили и шрифты уйдут, и первый кадр их не ждёт. Nuxt's own `@view-transition` goes with them.
- Страницу ошибки по этим адресам — 404, 500 — рисует тоже сервер и тоже без скриптов. **`error.vue` исполняется на сервере только для них**, поэтому не читает `window`;
  на остальных адресах ошибку показывает приложение. Нужен `future: { compatibilityVersion: 5 }`: без него сборка упадёт и скажет об этом.
- Повторить запрос некому: у `useFetch` такой страницы ставьте `retry: 1`, иначе один обрыв базы — уже страница ошибки.
- Тёмной темы нет: её класс ставит скрипт. Нужна — стилями `@media (prefers-color-scheme: dark)` или классом `dark` через `useHead`.
- `UIcon` — с `mode="svg"`: иначе вместе с иконкой едут стили масок.

## Проверка — `/test/open-pages`

По строке на адрес, на собранном сервере:

```ts
import { documentPage, formPage } from '@mttzzz/nuxt-stack/test/open-pages'

test('вход', () => formPage(`${stack.host}/auth/signin`))
test('карточка', () => documentPage(`${stack.host}/cards/1`, { text: 'Кухня', scripts: ['gallery'] }))
test('карточки нет', () => documentPage(`${stack.host}/cards/0`, { text: 'Карточка не найдена', status: 404 }))
```

`formPage`: the input, the `<title>` and the language of the page came in the HTML. `documentPage`: the status, the `<title>`, the text, exactly the named scripts (values of
`data-stack-keep`, in order), no script of the app, `<html lang>`, no manifest, and on a page with styles of its own no styles or fonts of the app.

[`check:live`](release.md#жив-ли-сайт--checklive) runs `formPage` on every `'form'` address of the deployed site: a form the server fails to draw is seen nowhere else,
guests get the shell and wait for the app.
