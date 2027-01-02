/** Kept while the last start of the app on an iPhone had no status bar: the styles that make the room for it (keyboard.ts writes them). */
export const ROOM_AT_ONCE = 'nuxt-stack:status-room'

/** Before the app is drawn, so that its head does not stand under the clock until keyboard.ts has come. The styles hold only while the window is as
 *  tall as that screen: with the bar they go by themselves, in the very frame the window gets shorter. */
export function makeRoomAtOnce(): CSSStyleSheet | undefined {
  try {
    const styles = localStorage.getItem(ROOM_AT_ONCE)
    if (!styles) return undefined
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(styles)
    document.adoptedStyleSheets.push(sheet)
    return sheet
  } catch {
    return undefined
  }
}
