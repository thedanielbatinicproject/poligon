/* global document, matchMedia */
// Applies the saved theme before the first paint, so a dark-theme page does not flash white.
(function () {
  try {
    var c = localStorage.getItem('poligon.theme');
    var dark =
      c === 'dark' ||
      ((c === null || c === 'auto') && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  } catch {
    // Storage blocked: the app applies the theme itself once it loads.
  }
})();
