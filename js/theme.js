import { getSettings } from './store.js';

export function applyTheme() {
  const ui = getSettings().ui;
  const html = document.documentElement;
  html.dataset.theme = ui.theme;
  html.style.setProperty('--scale', String(ui.scale || 1));
  document.body.classList.toggle('no-anim', !ui.animations || matchMedia('(prefers-reduced-motion: reduce)').matches);
  document.body.classList.toggle('show-clock', !!ui.clock);
  html.lang = getSettings().lang || 'en';
}
