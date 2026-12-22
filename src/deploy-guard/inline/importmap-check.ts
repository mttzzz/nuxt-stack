import { CHUNK_RELOAD_BLOCKED_EVENT } from '../events.ts'
import type { DeployGuardOptions } from '../types.ts'
import { EMIT_HELPER, screenHelpers } from './helpers.ts'

/* Браузер без import maps (iOS < 16.4). Nuxt кладёт entry в `<script type="importmap">` под именем `#entry`, и такой браузер показал бы
   500 «Module specifier '#entry'…», которую человек не поймёт. Скрипт стоит в конце <body>: import map уже в DOM, а отложенные
   module-скрипты ещё не исполнялись — `window.stop()` не даст им стартовать.

   - Нет import map на странице (цели сборки её не поддерживают) — приложение работает и так.
   - Пометка `failed` — ДО остановки: от неё скрипты entry получат `error`, и повтор страницы был бы ошибкой.
   - Событие — ПОСЛЕ: отчёт, начатый слушателем раньше, остановка оборвала бы вместе со всем остальным.
   - Копируем и через выделение поля: `navigator.clipboard` в старых браузерах и во встроенных окнах нет. */
export function buildImportmapCheckScript(theme: DeployGuardOptions['theme']): string {
  return String.raw`(function () {${EMIT_HELPER}${screenHelpers(theme)}
  var Script = window.HTMLScriptElement;
  if (!document.querySelector('script[type="importmap"]') || (Script.supports && Script.supports('importmap'))) {
    return;
  }
  if (window.__sdg) {
    window.__sdg.phase = 'failed';
  }
  window.stop();
  emit('${CHUNK_RELOAD_BLOCKED_EVENT}', { reason: 'unsupported-browser', missing: 'importmap' });

  var agent = navigator.userAgent;
  var ios = /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1);
  var screen = openScreen('data-sdg-unsupported', ios ? 'Версия iOS устарела' : 'Браузер устарел');
  if (ios) {
    addText(
      screen,
      'Нужна iOS 16.4 или новее: Настройки → Основные → Обновление ПО. Другой браузер на этом устройстве не поможет.'
    );
    addText(screen, 'Если обновление недоступно, скопируйте ссылку и откройте её на компьютере.');
  } else {
    addText(screen, 'Обновите браузер или откройте эту ссылку в другом браузере.');
  }
  var field = add(
    screen.card,
    'input',
    'display:block;box-sizing:border-box;width:100%;margin:16px 0 0;padding:10px 12px;border:1px solid ' + screen.colors.line +
      ';border-radius:8px;-webkit-appearance:none;appearance:none;background:' + screen.colors.fieldBg +
      ';color:' + screen.colors.fg + ';font-family:inherit;font-size:16px;line-height:1.4'
  );
  field.readOnly = true;
  field.value = location.href;
  field.setAttribute('aria-label', 'Адрес страницы');
  addButton(screen, 'Скопировать ссылку', function () {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(location.href).then(function () {
        report(true);
      }, copySelected);
    } else {
      copySelected();
    }
  });
  var note = add(screen.card, 'p', 'margin:12px 0 0;min-height:1.5em;font-size:14px;color:' + screen.colors.muted);
  note.setAttribute('aria-live', 'polite');

  function report(copied) {
    note.textContent = copied ? 'Ссылка скопирована' : 'Не удалось скопировать — выделите адрес вручную';
  }

  function copySelected() {
    field.focus();
    field.setSelectionRange(0, field.value.length);
    report(document.execCommand('copy'));
  }
})();`
}
