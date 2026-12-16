'use strict';

// Restore theme synchronously before React mounts to prevent a light/dark flash.
(() => {
  try {
    const root = document.documentElement;
    const t = localStorage.getItem('nav_theme');
    if (t === 'light' || t === 'dark') {
      root.dataset.theme = t;
    } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      root.dataset.theme = 'dark';
    } else {
      root.dataset.theme = 'light';
    }
    // Remove legacy custom font cache so the default system font stack is always used.
    localStorage.removeItem('nav_font');
  } catch {}
})();
