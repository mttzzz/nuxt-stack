/* BREAKAGES VISIBLE AT A GLANCE, and the same things done right. Each page has one breakage,
   and its rule must name it. */

/** A breakage and the rule that names it. */
export interface Defect {
  rule: string
  html: string
}

/* The portal shell: taken out of the flow, `body` under it has zero height, only the shell's body scrolls.
 * On such a page a rule once judged everything to be clipped. */
const shell = (header: string, body: string): string => `
<style>
  html, body { height: auto; margin: 0 }
  body { overflow: hidden }
  .shell { position: fixed; inset: 0; display: flex; flex-direction: column; overflow: hidden }
  .body { flex: 1; overflow-y: auto; padding: 16px }
</style>
<div class="shell">${header}<main class="body">${body}</main></div>`

const PHONE_AND_DATE = `
<div style="position:relative;height:40px">
  <span style="position:absolute;left:0">+375 29 123-45-67</span>
  <span style="position:absolute;left:90px">12.12.2026</span>
</div>`

const CROWDED_HEADER = `
<div style="display:flex;gap:8px;width:360px">
  <h1 style="margin:0;min-width:0;flex:1 1 0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">Завершённые заказы</h1>
  <button style="flex:none;width:190px">Все завершённые</button>
  <button style="flex:none;width:160px">Столбцы</button>
</div>`

/** A cross of 20 px whose `::after` goes 10 px out of it on every side; `after`: more of its styles. */
const cross = (style: string, after = ''): string => `<style>
  .cross { width: 20px; height: 20px; min-width: 0; min-height: 0; padding: 0; border: 0 }
  .cross::after { content: ''; position: absolute; inset: -10px; ${after} }
</style><button class="cross" aria-label="Закрыть" style="${style}">×</button>`

export const DEFECTS: Record<string, Defect> = {
  '/overlap': { rule: 'тексты наехали', html: `<main><h1>Мои клиенты</h1>${PHONE_AND_DATE}</main>` },
  '/overlap-below': {
    rule: 'тексты наехали',
    html: shell(
      '<h1 style="margin:8px">Карточка заказа</h1>',
      `<div style="height:1400px">Описание</div>${PHONE_AND_DATE}`,
    ),
  },
  '/overlap-in-shell': {
    rule: 'тексты наехали',
    html: shell(
      '<h1 style="margin:8px">Карточка заказа</h1>',
      `<div style="display:flex;width:200px">
        <span style="width:60px;white-space:nowrap">Запущен в производство</span>
        <span style="white-space:nowrap">Частично на складе</span>
      </div>`,
    ),
  },
  /* `body` is as tall as the screen and the content is longer: the window clips it, not `body`. */
  '/overlap-past-body': {
    rule: 'тексты наехали',
    html: `<style>html, body { height: 100% } body { overflow-x: hidden }</style>
    <main><h1>Карточка заказа</h1><div style="height:1400px">Описание</div>${PHONE_AND_DATE}</main>`,
  },
  '/glued-boxes': {
    rule: 'слова слиплись',
    html: '<main><h1>Карточка заказа</h1><div style="display:flex"><div>Склад</div><div>Конечный</div></div></main>',
  },
  '/glued-words': {
    rule: 'слова слиплись',
    html: '<main><h1>Доступ устройства</h1><p><span>Доступ до</span><span>Без срока</span></p></main>',
  },
  '/title-lost': {
    rule: 'заголовок пропал',
    html: `<main>${CROWDED_HEADER}<p>Список заказов за месяц</p></main>`,
  },
  '/title-lost-in-shell': {
    rule: 'заголовок пропал',
    html: shell(CROWDED_HEADER, '<p>Список заказов за месяц</p>'),
  },
  '/title-truncated': {
    rule: 'подпись усечена',
    html: `<main>
      <h1 style="width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">Анна Ковалёва, заказы за прошлый год</h1>
      <p>Карточка клиента</p>
    </main>`,
  },
  /* `overflow` of a word in the line clips nothing, the caption does. */
  '/title-truncated-inline': {
    rule: 'подпись усечена',
    html: `<main><h1 style="width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><span style="overflow:hidden">Анна Ковалёва, заказы за прошлый год</span></h1></main>`,
  },
  /* A part that clips its own words, itself cut by the caption. */
  '/title-truncated-part': {
    rule: 'подпись усечена',
    html: `<main><h1 style="width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">Заказ <span style="display:inline-block;width:240px;overflow:hidden">Анны Ковалёвой</span></h1></main>`,
  },
  /* The part has cut its own words, not the caption around it. */
  '/part-cut-in-title': {
    rule: 'текст обрезан',
    html: `<main><h1 style="width:200px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis"><span style="display:block;overflow:hidden"><span>Подписка неактивна, продлите её до конца месяца</span></span></h1></main>`,
  },
  '/endless-repaint': {
    rule: 'вечная перерисовка',
    html: `<main><style>@keyframes shimmer{from{background-position:0}to{background-position:200px}}</style>
      <h1>Ответ помощника</h1>
      <p style="background:linear-gradient(90deg,#fff,#eee);animation:shimmer 2s linear infinite">Собираю отчёт за месяц</p></main>`,
  },
  '/chart-label': {
    rule: 'текст обрезан',
    html: `<main><h1>Выручка по месяцам</h1><svg width="300" height="80"><text x="20" y="40" text-anchor="end">200 тыс.</text></svg></main>`,
  },
  /* The page scrolls sideways, the card does not: what the card has cut off, the page cannot bring back. */
  '/button-cut-by-card': {
    rule: 'за краем',
    html: `<main style="width:300px;overflow-x:auto">
      <h1>Файлы договора</h1><div style="width:700px;height:20px;background:#eee"></div>
      <div style="width:280px;overflow:hidden">
        <button aria-label="Удалить" style="margin-left:100%;width:40px;height:40px"><svg width="20" height="20"><rect width="20" height="20"/></svg></button>
      </div>
    </main>`,
  },
  '/out-of-plate': {
    rule: 'текст вылез из плашки',
    html: `<main>
      <h1>Файлы заказа</h1>
      <div style="width:200px;border:1px solid #ccc;padding:8px;white-space:nowrap">Акт приёмки заказа, вторая очередь.pdf</div>
    </main>`,
  },
  '/over-cell': {
    rule: 'текст на соседней ячейке',
    html: `<main>
      <h1>Клиенты партнёра</h1>
      <table style="table-layout:fixed;width:360px"><tbody><tr>
        <td style="width:100px;white-space:nowrap">Государственное учреждение</td>
        <td style="width:260px;padding-left:120px">29 123-45-67</td>
      </tr></tbody></table>
    </main>`,
  },
  '/chevron': {
    rule: 'значок на тексте',
    html: `<main>
      <h1>Выбор склада</h1>
      <button role="combobox" aria-label="Склад" aria-expanded="false" style="position:relative;width:180px;text-align:left;overflow:hidden;white-space:nowrap">
        Склад с длинным именем<svg width="20" height="20" style="position:absolute;right:2px;top:6px;background:#ccc"></svg>
      </button>
    </main>`,
  },
  '/search-cross': {
    rule: 'значок на тексте',
    html: `<main>
      <h1>Поиск по складу</h1>
      <div style="position:relative;width:240px">
        <input type="search" placeholder="Поиск товара" style="width:100%;box-sizing:border-box">
        <span style="position:absolute;right:4px;top:6px">
          <button aria-label="Очистить" style="min-height:20px;width:24px;height:24px;padding:0">×</button>
        </span>
      </div>
    </main>`,
  },
  '/hint-cut': {
    rule: 'подсказка обрезана',
    html: `<main><h1>Заказы склада</h1>
      <input aria-label="Найти заказ" placeholder="Найти заказ" style="width:120px;box-sizing:border-box;padding:4px 36px"></main>`,
  },
  /* The words fit as they are written, not as they are drawn. */
  '/hint-cut-capitals': {
    rule: 'подсказка обрезана',
    html: `<main><h1>Заказы склада</h1>
      <input aria-label="Найти заказ" placeholder="найти заказ" style="width:132px;box-sizing:border-box;text-transform:uppercase;font-variant-numeric:tabular-nums"></main>`,
  },
  '/hint-cut-spaced': {
    rule: 'подсказка обрезана',
    html: `<main><h1>Заказы склада</h1>
      <input aria-label="Найти заказ" placeholder="найти заказ" style="width:132px;box-sizing:border-box;letter-spacing:2px"></main>`,
  },
  /* The line kept free for the button is free only while the text fits. */
  '/button-over-long-text': {
    rule: 'значок на тексте',
    html: `<main>
      <h1>Заметка к заказу</h1>
      <div style="position:relative;width:240px">
        <textarea aria-label="Заметка" style="display:block;width:100%;height:90px;box-sizing:border-box;padding:8px 8px 34px">Позвонить за час до доставки, въезд со двора, пропуск на охране, спросить Анну или Олега, подъёмник занят до полудня</textarea>
        <span style="position:absolute;right:6px;bottom:4px"><button aria-label="Отправить" style="width:24px;height:24px;min-height:24px;padding:0">›</button></span>
      </div>
    </main>`,
  },
  '/sticky-header': {
    rule: 'закреплённое закрыло',
    html: `<main><h1>Права ролей</h1><div style="height:45vh;overflow:auto"><table>
      <thead style="position:sticky;top:0;background:#eef"><tr><th style="height:38vh">Право</th><th>Менеджер</th></tr></thead>
      <tbody>${'<tr><td>Просмотр заказов</td><td><input type="checkbox" aria-label="право"></td></tr>'.repeat(40)}</tbody>
    </table></div></main>`,
  },
  /* A pinned column that leaves no side free: whatever way the table is scrolled, the button stays under it. */
  '/pinned-wide': {
    rule: 'закреплённое закрыло',
    html: `<main><h1>Матрица прав</h1><div style="overflow:auto"><table style="width:900px"><tbody>${'<tr><td style="position:sticky;left:0;background:#eef"><div style="width:364px">Просмотр заказов</div></td><td><button aria-label="Разрешить" style="width:40px;height:40px">+</button></td><td style="width:400px"></td></tr>'.repeat(
      3,
    )}</tbody></table></div></main>`,
  },
  /* A defect far below the first screen. */
  '/below-fold': {
    rule: 'за краем',
    html: `<main><h1>Отчёт склада</h1><div style="height:1400px">Таблица</div><div style="overflow:hidden">
      <button style="width:500px;height:40px;background:#0a0;border:0">Выгрузить отчёт</button>
    </div></main>`,
  },
  /* One defect in every row: one cause. */
  '/glued-rows': {
    rule: 'слова слиплись',
    html: `<main><h1>Склады области</h1><ul>${'<li style="display:flex"><div>Склад</div><div>Конечный</div></li>'.repeat(5)}</ul></main>`,
  },
  '/unreachable': {
    rule: 'не долистать',
    html: `<div style="position:fixed;inset:0;overflow:hidden;display:flex;flex-direction:column">
      <h1 style="margin:8px">Права сотрудника</h1>
      <div style="flex:none;height:60vh;margin:8px;overflow:hidden">
        <p>Сорок прав подряд</p><div style="height:70vh"></div><button>Сохранить</button>
      </div>
    </div>`,
  },
  /* The room around it goes to the neighbour, or to nobody. */
  '/tiny-target-covered': {
    rule: 'мелкая цель',
    html: `<main><h1>Файлы заказа</h1><div style="display:flex;margin-left:40px">${cross('position:relative')}
      <button style="position:relative;height:40px">Скачать</button></div></main>`,
  },
  '/tiny-target-dead-area': {
    rule: 'мелкая цель',
    html: `<main><h1>Файлы заказа</h1><div style="display:flex"><button style="height:40px">Скачать</button>
      ${cross('position:relative', 'pointer-events: none')}</div></main>`,
  },
  '/dead-link': {
    rule: 'ссылка в никуда',
    html: '<main><h1>Меню портала</h1><nav><a href="/ok">Клиенты</a> <a href="/cals">Звонки за день</a></nav></main>',
  },
  '/mouse-only': {
    rule: 'только мышью',
    html: `<main><h1>Сортировка заявок</h1><table>
      <thead><tr><th style="cursor:pointer" onclick="1">Дата заявки</th></tr></thead><tbody><tr><td>12.12.2026</td></tr></tbody>
    </table></main>`,
  },
  '/broken-image': {
    rule: 'битая картинка',
    html: '<main><h1>Фото заказа</h1><img alt="Коробка" width="200" height="120" src="/photos/none.png"></main>',
  },
  '/raw-id': {
    rule: 'сырой id',
    html: `<main><h1>Карточка заказа</h1><dl>
      <dt>Менеджер</dt><dd>clq2x8y7z0001abcd1234efgh</dd><dt>Склад</dt><dd>3f2504e0-4f89-41d3-9a0c-0305e82c3301</dd>
    </dl></main>`,
  },
}

/** Breakages that cannot be seen at a glance at the right width: on a computer everything is in place. */
export const PHONE_ONLY: Record<string, Defect> = {
  '/phone-only': {
    rule: 'за краем',
    html: `<style>.app { overflow: hidden }</style><div class="app"><main>
      <h1>Черновик заказа</h1>
      <div style="display:flex;gap:8px">
        <button style="flex:none;width:340px">Отправить черновик</button><button aria-label="Удалить черновик" style="flex:none;width:60px"></button>
      </div>
    </main></div>`,
  },
}

/** Correct pages: all rules must stay silent on them. */
export const CORRECT: Record<string, string> = {
  '/ok-clip': `<main>
    <div style="display:flex;gap:8px;align-items:center">
      <h1 title="Очень длинное название страницы целиком" style="margin:0;width:140px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:20px">Очень длинное название страницы целиком</h1>
      <button>Создать роль</button>
    </div>
    <div style="height:120px;overflow:auto;border:1px solid">
      ${['Первая', 'Вторая', 'Третья', 'Четвёртая', 'Пятая'].map((name) => `<p>${name} строка таблицы заказов</p>`).join('')}
    </div>
    <p style="margin:0">Загружено 50 из 181 заказа портала</p>
    <a href="/docs" target="_blank">Документация</a>
  </main>`,
  '/ok-shell': shell(
    '<div style="display:flex;gap:8px;padding:8px"><h1 style="margin:0">Создание заказа</h1></div>',
    `<p>Клиент Анна Ковалёва</p><p>Телефон 29 123-45-67</p>
    <p>Петр<mark>ов</mark> <b>N-7000</b>, <i>Минск</i></p>
    <div style="display:flex;gap:8px"><div>Склад</div><div>Конечный</div></div>
    <div style="height:1400px">Описание</div>
    <button>Сохранить</button><p>Конец карточки</p>
    <div role="status" style="position:absolute;transform:translateX(-100%);opacity:0;pointer-events:none">Step 1 of 13</div>`,
  ),
  '/ok-image': `<main>
    <h1>Фото объекта</h1>
    <img alt="Дверь" width="80" height="60" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7">
    <img alt="Логотип" width="80" height="60" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'%3E%3Crect width='10' height='10' fill='teal'/%3E%3C/svg%3E">
    <p>Ниже — ещё фото</p>
    <div style="height:3000px"></div>
    <img alt="Окно" loading="lazy" width="80" height="60" src="/photos/lazy.gif">
  </main>`,
  '/ok-id': `<main>
    <h1>Подключение к складу</h1>
    <p>Ключ партнёра:</p><code>3f2504e0-4f89-41d3-9a0c-0305e82c3301</code>
    <p>Заказ ORD-2026-000123, договор 001ИЕ-25к</p><p>check@example.com</p>
  </main>`,
  /* Ordinary ancestors do not clip what is taken out of the flow, however small they are. */
  '/ok-fixed': `<main>
    <h1>Переписка</h1><p>Здравствуйте, когда доставка?</p>
    <div style="width:60px;height:20px;overflow:hidden"><button style="position:fixed;right:16px;bottom:16px">Ответить клиенту</button></div>
    <div style="position:relative;height:60px"><div style="width:40px;overflow:hidden">
      <span style="position:absolute;left:0;top:20px;white-space:nowrap">Ответим в течение дня</span>
    </div></div>
  </main>`,
  /* A third-party widget: whatever it is like, the inspection was asked not to look at it. */
  '/ok-ignored': `<main>
    <h1>Доставка</h1><p>Склад на проспекте</p>
    <div data-inspect-ignore><p style="color:#eee">undefined</p><a href="/cals">Карта</a><div style="cursor:pointer">+</div></div>
  </main>`,
  /* A small button in a header that stays put, over a small button of a row scrolled beneath it: what is hidden cannot be pressed by mistake. */
  '/ok-under-header': `<main><h1>Заказы</h1>
    <div id="box" style="height:200px;width:200px;overflow:auto">
      <div style="position:sticky;top:0;height:48px;display:flex;align-items:center;background:#fff">
        <button aria-label="Выбрать все" style="width:16px;height:16px;min-width:0;min-height:0;padding:0">✓</button>
      </div>
      <div style="height:48px;display:flex;align-items:center">
        <button aria-label="Выбрать строку" style="width:16px;height:16px;min-width:0;min-height:0;padding:0">1</button>
      </div>
      <div style="height:400px"></div>
    </div>
    <script>document.getElementById('box').scrollTop = 40</script></main>`,
  /* A notice over the edge of a wide button: whoever misses its small cross still hits the cross. */
  '/ok-tiny-target-with-area': `<main><h1>Заказы</h1>
    <button style="position:absolute;left:16px;right:4px;top:100px;height:200px">Открыть заказ</button>
    <div role="status" style="position:fixed;right:16px;top:60px;width:200px;height:70px;background:#fff;border:1px solid #999">
      <p style="margin:8px">Сохранено</p>${cross('position:absolute;right:16px;top:44px')}
    </div></main>`,
  /* A two-line caption at any width is intentional. */
  '/ok-caption': '<main><h1>Быстрые действия</h1><button style="width:110px;height:60px">Новый заказ</button></main>',
  /* Shortened, and the whole of it is in a tooltip of Nuxt UI. */
  /* A veil that runs over the words is wider than they are. */
  '/ok-veiled-caption': `<main><style>.veil::after{content:'';position:absolute;inset:0;width:200%;animation:veil 2s linear infinite}@keyframes veil{to{transform:translateX(50%)}}</style>
    <h1 class="veil" style="position:relative;width:200px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">Новый заказ</h1></main>`,
  '/ok-ignored-caption': `<main><h1 style="width:200px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis"><span data-inspect-ignore>Подписка неактивна, продлите её до конца месяца</span></h1></main>`,
  /* The width is named in the animation and does not change. */
  '/ok-endless': `<main><style>@keyframes run{0%,to{width:50%}0%{transform:translateX(-100%)}to{transform:translateX(200%)}}</style>
    <h1>Отправка файлов</h1><div style="overflow:hidden;width:200px"><div style="height:4px;background:#36c;animation:run 2s linear infinite"></div></div></main>`,
  '/ok-tooltip-caption': `<main><h1>Заказы</h1><button data-state="closed" data-grace-area-trigger style="width:120px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">Отправить заказ на склад</button></main>`,
  /* A field whole in itself goes out of a wide table on purpose; one with text, a hint nobody sees and one that fits to the pixel have nothing cut. */
  '/ok-hints': `<main><h1>Остатки склада</h1>
    <div style="overflow-x:auto"><table style="width:1700px"><tbody><tr><td style="width:250px">Дверь белая</td>
      <td><input aria-label="Комментарий" placeholder="Комментарий к остатку на складе" style="width:320px;box-sizing:border-box"></td></tr></tbody></table></div>
    <input aria-label="Клиент" value="Анна Ковалёва" placeholder="Имя, телефон или адрес клиента" style="width:140px;box-sizing:border-box">
    <style>.label::placeholder { color: transparent }</style>
    <input class="label" aria-label="Город" placeholder="Город, улица, дом и квартира клиента" style="width:140px;box-sizing:border-box">
    <span style="display:inline-block;position:relative"><span style="visibility:hidden;white-space:nowrap;padding:0 11px">Номер заказа</span><input
      aria-label="Номер заказа" placeholder="Номер заказа" style="position:absolute;left:0;top:0;width:100%;box-sizing:border-box;border:1px solid #999"></span>
  </main>`,
  /* A line of the field is kept free for the button. */
  '/ok-button-under-text': `<main>
      <h1>Заметка к заказу</h1>
      <div style="position:relative;width:240px">
        <textarea aria-label="Заметка" style="display:block;width:100%;height:90px;box-sizing:border-box;padding:8px 8px 34px">Позвонить</textarea>
        <span style="position:absolute;right:6px;bottom:4px"><button aria-label="Отправить" style="width:24px;height:24px;min-height:24px;padding:0">›</button></span>
      </div>
    </main>`,
  /* An icon button whose caption is left to a screen reader on a phone. */
  '/ok-reader-caption': `<main><h1>Заказ</h1><button style="position:relative;width:60px;height:60px;padding:0"><svg width="20" height="20"><rect width="20" height="20"/></svg><span
    style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;text-overflow:ellipsis">Войти как пользователь</span></button></main>`,
  /* Every cell hides what is longer than itself, and the button is whole inside its cell. */
  '/ok-hiding-cells': `<main>
    <h1>Статусы склада</h1>
    <div style="overflow-x:auto"><table style="table-layout:fixed;width:1600px"><tbody><tr>
      <td style="overflow:hidden">Новая заявка</td><td style="overflow:hidden">В работе</td>
      <td style="overflow:hidden"><button aria-label="Удалить статус" style="width:40px;height:40px">×</button></td>
    </tr></tbody></table></div>
  </main>`,
  /* A column pinned on one side: what it hides comes into view when the table is scrolled sideways. */
  '/ok-pinned-column': `<main><h1>Права ролей</h1><div style="overflow:auto"><table style="width:900px"><tbody>${'<tr><td style="position:sticky;left:0;background:#eef"><div style="width:190px">Просмотр заказов</div></td><td><button aria-label="Разрешить" style="width:40px;height:40px">+</button></td><td style="width:600px"></td></tr>'.repeat(
    3,
  )}</tbody></table></div></main>`,
  /* A notice lies over the page text, and its words end where the covered words begin. */
  '/ok-toast-over-text': `<main>
    <h1>Заметки проекта</h1>
    <p style="position:absolute;left:150px;top:100px;margin:0">первое сообщение</p>
    <div role="status" style="position:fixed;left:0;top:92px;width:200px;height:40px;background:#fff;border:1px solid #999">
      <span style="position:absolute;left:0;top:7px;width:149px;text-align:right">сбой</span>
    </div>
    <p style="position:absolute;left:0;top:200px;width:150px;margin:0;text-align:right">последнее слово</p>
    <div role="status" style="position:fixed;left:130px;top:192px;width:200px;height:40px;background:#fff;border:1px solid #999">
      <span style="position:absolute;left:19px;top:7px">итог</span>
    </div>
  </main>`,
  /* A head that has not reached its place yet has the page above it. */
  '/ok-head-on-its-way': `<main><h1>Смены недели</h1><div style="height:45vh;overflow:auto">
    ${'<p style="margin:0;height:38px">Пояснение к сменам</p>'.repeat(10)}
    <table style="width:100%"><thead style="position:sticky;top:0;background:#eef"><tr><th>Салон</th><th>Смена</th></tr></thead>
    <tbody>${'<tr><td>Гомель, улица Ильича</td><td>весь день</td></tr>'.repeat(60)}</tbody></table></div></main>`,
  '/ok-table': `<main>
    <h1>Клиенты области</h1>
    <div style="overflow-x:auto"><table><tbody><tr>
      <td style="white-space:nowrap">Государственное учреждение по подготовке кадров</td><td style="white-space:nowrap">29 123-45-67</td>
    </tr></tbody></table></div>
    <table><thead style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)"><tr>
      <th style="white-space:nowrap;max-width:0">Название организации</th><th>Телефон</th>
    </tr></thead><tbody><tr><td>Отдел кадров</td><td>29 765-43-21</td></tr></tbody></table>
  </main>`,
}
