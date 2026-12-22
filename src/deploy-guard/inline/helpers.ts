import type { DeployGuardOptions, ScreenPalette } from '../types.ts'

/* Общие куски inline-скриптов. Скрипт — СТРОКА в синтаксисе ES5: он обязан разобраться в любом древнем браузере, а его функция после
   сборщика была бы уже esnext. Комментарии остаются снаружи — текст едет в HTML каждой страницы. */

const NEUTRAL_LIGHT: ScreenPalette = {
  bg: '#ffffff',
  fg: '#171717',
  muted: '#525252',
  accent: '#171717',
  onAccent: '#ffffff',
  line: '#d4d4d4',
  fieldBg: '#f5f5f5',
}

const NEUTRAL_DARK: ScreenPalette = {
  bg: '#171717',
  fg: '#ededed',
  muted: '#a3a3a3',
  accent: '#ededed',
  onAccent: '#171717',
  line: '#404040',
  fieldBg: '#262626',
}

/** Палитры экранов проекта: незаданный цвет — нейтральный. */
export function palettesOf(theme: DeployGuardOptions['theme']): { light: ScreenPalette; dark: ScreenPalette } {
  return { light: { ...NEUTRAL_LIGHT, ...theme?.light }, dark: { ...NEUTRAL_DARK, ...theme?.dark } }
}

/** Значение CSS-свойства `font`. */
export function fontOf(theme: DeployGuardOptions['theme']): string {
  const own = theme?.font === undefined ? '' : `${JSON.stringify(theme.font)},`
  return `16px/1.5 ${own}system-ui,-apple-system,"Segoe UI",Roboto,sans-serif`
}

/** Значение литералом внутри `<script>`: `<` не даёт строке закрыть тег. */
export function toInlineLiteral(value: unknown): string {
  return JSON.stringify(value).replaceAll('<', String.raw`\u003c`)
}

/** Событие окна; у старых WebKit конструктора `CustomEvent` нет. */
export const EMIT_HELPER = `
  function emit(name, detail) {
    var event;
    try {
      event = new CustomEvent(name, { detail: detail });
    } catch (e) {
      event = document.createEvent('CustomEvent');
      event.initCustomEvent(name, false, false, detail);
    }
    window.dispatchEvent(event);
  }
`

/* Экран на всё окно. Стили — через CSSOM: `style-src` в CSP его не запрещает. Тема — класс на <html>, как у @nuxtjs/color-mode, иначе
   системная. Пока парсится <head>, <body> ещё нет, и экран ложится прямо в <html>. */
export function screenHelpers(theme: DeployGuardOptions['theme']): string {
  return String.raw`
  var PALETTES = ${toInlineLiteral(palettesOf(theme))};
  var FONT = ${toInlineLiteral(`font:${fontOf(theme)}`)};

  function add(parent, tag, css, text) {
    var node = document.createElement(tag);
    node.style.cssText = css;
    if (text) {
      node.textContent = text;
    }
    parent.appendChild(node);
    return node;
  }

  function openScreen(marker, title) {
    var theme = document.documentElement.className;
    var light = /(^|\s)light(\s|$)/.test(theme);
    if (!light && !/(^|\s)dark(\s|$)/.test(theme) && window.matchMedia) {
      light = window.matchMedia('(prefers-color-scheme: light)').matches;
    }
    var colors = light ? PALETTES.light : PALETTES.dark;
    var root = add(
      document.body || document.documentElement,
      'div',
      'position:fixed;top:0;right:0;bottom:0;left:0;z-index:2147483647;display:flex;box-sizing:border-box;padding:24px 20px;' +
        'overflow:auto;background:' + colors.bg + ';color:' + colors.fg + ';' + FONT
    );
    root.setAttribute(marker, '');
    var card = add(root, 'div', 'box-sizing:border-box;width:100%;max-width:420px;margin:auto');
    if (title) {
      root.setAttribute('role', 'dialog');
      root.setAttribute('aria-modal', 'true');
      root.setAttribute('aria-label', title);
      add(card, 'h1', 'margin:0 0 12px;font-size:24px;line-height:1.25;font-weight:700;color:' + colors.accent, title);
    }
    return { root: root, card: card, colors: colors };
  }

  function addText(screen, text) {
    add(screen.card, 'p', 'margin:0 0 12px', text);
  }

  function addButton(screen, text, onClick) {
    var button = add(
      screen.card,
      'button',
      'display:block;width:100%;min-height:44px;margin:12px 0 0;padding:0 16px;border:0;border-radius:8px;' +
        '-webkit-appearance:none;appearance:none;background:' + screen.colors.accent + ';color:' + screen.colors.onAccent +
        ';font-family:inherit;font-size:16px;font-weight:600;cursor:pointer',
      text
    );
    button.type = 'button';
    button.onclick = onClick;
    return button;
  }
`
}
