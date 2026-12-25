import { CHUNK_RELOAD_BLOCKED_EVENT } from '../events.ts'
import type { DeployGuardOptions } from '../types.ts'
import { EMIT_HELPER, screenHelpers } from './helpers.ts'

/* A browser without import maps (iOS < 16.4). Nuxt puts the entry into `<script type="importmap">` under
   the name `#entry`, and such a browser would show a 500 «Module specifier '#entry'…» that a person won't
   understand. The script is at the end of <body>: the import map is already in the DOM, and the deferred
   module scripts haven't run yet — `window.stop()` won't let them start.

   - No import map on the page (the build targets don't support it) — the app works as it is.
   - The `failed` mark is set BEFORE stopping: the stop makes the entry scripts get `error`, and retrying
     the page would be a mistake.
   - The event is sent AFTER: a report started earlier by a listener would be aborted by the stop along with
     everything else.
   - We also copy via field selection: old browsers and in-app windows have no `navigator.clipboard`. */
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
