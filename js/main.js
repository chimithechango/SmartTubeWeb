// App shell: sidebar, routes, back handling, screensaver, clock and offline support.

import { initNav, setBackFallback, focusEl, focusFirst } from './nav.js';
import { defineRoute, startRouter, back, currentHash } from './router.js';
import { applyTheme } from './theme.js';
import { getSettings, onChange, hasBackend } from './store.js';
import { icon } from './icons.js';
import { el, esc } from './util.js';

const NAV = [
  { route: '#/search', label: 'Search', icon: 'search', match: /^\/search/ },
  { route: '#/', label: 'Home', icon: 'home', match: /^\/?$|^\/home$/ },
  { route: '#/subscriptions', label: 'Subscriptions', icon: 'subscriptions', match: /^\/subscriptions/ },
  { route: '#/channels', label: 'Channels', icon: 'channels', match: /^\/channels/ },
  { route: '#/browse/trending', label: 'Trending', icon: 'trending', match: /^\/browse\/trending/ },
  { route: '#/browse/music', label: 'Music', icon: 'music', match: /^\/browse\/music/ },
  { route: '#/browse/gaming', label: 'Gaming', icon: 'gaming', match: /^\/browse\/gaming/ },
  { route: '#/browse/news', label: 'News', icon: 'news', match: /^\/browse\/news/ },
  { route: '#/browse/live', label: 'Live', icon: 'live', match: /^\/browse\/live/ },
  { route: '#/shorts', label: 'Shorts', icon: 'shorts', match: /^\/(?:browse\/)?shorts/, hide: () => getSettings().ui.hideShorts },
  { route: '#/browse/sports', label: 'Sports', icon: 'sports', match: /^\/browse\/sports/ },
  { route: '#/library', label: 'Library', icon: 'library', match: /^\/library|^\/playlist\/local/ },
  { route: '#/history', label: 'History', icon: 'history', match: /^\/history/ },
  { route: '#/settings', label: 'Settings', icon: 'settings', match: /^\/settings/ },
];

// Old-style links: ?v=VIDEO_ID or ?list=... at the site root.
(() => {
  const q = new URLSearchParams(location.search);
  const v = q.get('v');
  const list = q.get('list');
  if (v || list) {
    const hash = v ? `#/watch?${new URLSearchParams({ v, ...(list ? { list } : {}), ...(q.get('t') ? { t: parseInt(q.get('t')) } : {}) })}` : `#/playlist/${encodeURIComponent(list)}`;
    history.replaceState(null, '', location.pathname + hash);
  }
})();

defineRoute(/^\/?$|^\/home$/, () => import('./views/home.js'));
defineRoute(/^\/(?:browse\/)?shorts$/, () => import('./views/shorts.js'));
defineRoute(/^\/browse\/(\w+)$/, () => import('./views/browse.js'));
defineRoute(/^\/subscriptions$/, () => import('./views/subscriptions.js'), { cache: false });
defineRoute(/^\/(channels)$/, () => import('./views/subscriptions.js'), { cache: false });
defineRoute(/^\/search$/, () => import('./views/search.js'));
defineRoute(/^\/channel\/([^/]+)$/, () => import('./views/channel.js'));
defineRoute(/^\/playlist\/(local)\/([^/]+)$/, () => import('./views/playlist.js'), { cache: false });
defineRoute(/^\/playlist\/([^/]+)$/, () => import('./views/playlist.js'));
defineRoute(/^\/watch$/, () => import('./views/watch.js'), { cache: false });
defineRoute(/^\/library$/, () => import('./views/library.js'), { cache: false });
defineRoute(/^\/(history)$/, () => import('./views/library.js'), { cache: false });
defineRoute(/^\/settings(?:\/(\w+))?$/, () => import('./views/settings.js'), { cache: false });

function buildSidebar() {
  const side = document.getElementById('sidebar');
  side.innerHTML = `<div class="brand" aria-hidden="true">${icon('play')}<span>SmartTube<small>web</small></span></div>`;
  const nav = el('<nav class="side-nav" data-nav-memory aria-label="Main"></nav>');
  for (const n of NAV) {
    if (n.hide?.()) continue;
    const a = el(`<a class="side-item focusable" href="${n.route}" data-route="${n.route}">${icon(n.icon)}<span>${esc(n.label)}</span></a>`);
    a.addEventListener('click', (e) => {
      // Re-selecting the current page refreshes it.
      if (location.hash === n.route || (n.route === '#/' && (location.hash === '' || location.hash === '#/'))) {
        e.preventDefault();
        focusFirst(document.getElementById('view'));
      }
    });
    nav.appendChild(a);
  }
  side.appendChild(nav);
  markActive(currentHash().slice(1).split('?')[0]);
}

function markActive(path) {
  document.querySelectorAll('.side-item').forEach((a) => {
    const n = NAV.find((x) => x.route === a.dataset.route);
    const on = !!n?.match.test(path || '/');
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

function onBack() {
  const path = (location.hash || '#/').slice(1).split('?')[0];
  const side = document.getElementById('sidebar');
  if (/^\/?$|^\/home$/.test(path) && !document.body.classList.contains('watching')) {
    // On Home, Back moves focus to the menu instead of leaving the app.
    if (!side.contains(document.activeElement)) focusEl(side.querySelector('.side-item.active') || side.querySelector('.side-item'));
    return;
  }
  back();
}

// ---- Screensaver: dims and shows a clock while browsing idly ----
let idleTimer;
function resetIdle() {
  clearTimeout(idleTimer);
  const ss = document.getElementById('screensaver');
  if (!ss.hidden) {
    ss.hidden = true;
    return true;
  }
  const min = Number(getSettings().ui.screensaver);
  if (min > 0) idleTimer = setTimeout(() => {
    if (document.body.classList.contains('watching')) return resetIdle();
    ss.hidden = false;
    tickClock();
  }, min * 60000);
  return false;
}

function tickClock() {
  const t = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  document.getElementById('clock').textContent = t;
  const ss = document.querySelector('#screensaver .ss-time');
  if (ss) ss.textContent = t;
}

function boot() {
  applyTheme();
  buildSidebar();
  initNav();
  setBackFallback(onBack);
  onChange((k) => {
    if (k === 'settings' || k === '*') {
      buildSidebar();
      applyTheme();
    }
  });
  startRouter(document.getElementById('view'), (path) => markActive(path));

  // Swallow the key that wakes the screensaver.
  document.addEventListener('keydown', (e) => {
    if (resetIdle()) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);
  ['pointerdown', 'pointermove', 'wheel'].forEach((ev) => document.addEventListener(ev, () => resetIdle(), { passive: true, capture: true }));
  resetIdle();
  tickClock();
  setInterval(tickClock, 15000);

  // Get YouTube's player ready while the user browses, so the first video starts sooner.
  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 1500));
  idle(() => {
    const s = getSettings();
    const native = s.backend === 'invidious' && s.player.engine !== 'embed';
    if (!hasBackend()) return;
    // YouTube's player is also the fallback when an Invidious server can't play a video.
    import('./player/embed.js').then((m) => m.preloadPlayerApi());
    if (native) import('./player/native.js').then((m) => !m.nativeUnreliable() && m.preloadShaka());
  });

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

boot();
