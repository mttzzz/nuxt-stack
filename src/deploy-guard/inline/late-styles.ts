/* A stylesheet of <head> that does not come. Until it does, a browser paints nothing at all, the loading screen included: the page stays blank.
   Two seconds later the stylesheet stops holding the page (`media`), and the loading screen is seen.

   - The app waits for its styles as before, only now by `state.styled`: a browser starts modules as soon as no stylesheet holds them, and the
     page would be seen without its look (runtime/first-screen.client.ts).
   - Only under our loading screen. It brings its styles with it; a page drawn by the server or a template of the project may not.
   - The request goes on: with another `media` it is neither repeated nor dropped.
   - One whose `media` does not match holds nothing already: a project that brings styles in late by `onload` keeps its own way.
   - `sheet` is there as soon as the answer is, a failure too: what is over says nothing more, and waiting for it would last forever. */

/** A stylesheet still on its way that holds nothing. The watchdog counts it among what the app waits for. */
export const HELD_MEDIA = 'not all'
const PATIENCE_MS = 2000

export function buildLateStylesScript(): string {
  return String.raw`(function () {
  var state = window.__sdg;
  setTimeout(function () {
    if (!state || state.phase !== 'loading' || !document.querySelector('[data-sdg-loading]')) {
      return;
    }
    var late = [].filter.call(document.querySelectorAll('link[rel="stylesheet"]'), function (link) {
      return !link.sheet && (!link.media || matchMedia(link.media).matches);
    });
    state.styled = Promise.all(late.map(function (link) {
      var media = link.media;
      link.media = '${HELD_MEDIA}';
      return new Promise(function (done) {
        function over() {
          link.media = media;
          done();
        }
        link.addEventListener('load', over);
        link.addEventListener('error', over);
      });
    }));
  }, ${String(PATIENCE_MS)});
})();`
}
