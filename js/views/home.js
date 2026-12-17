// Home: TV-style rows, one per enabled section (Settings › Home sections).

import { el, esc } from '../util.js';
import { api } from '../api/index.js';
import { row, staticRow, emptyState, openShort } from '../ui.js';
import { go } from '../router.js';
import { getSettings, hasBackend, history, playlists, saved, subs, HOME_SECTIONS, WATCH_LATER } from '../store.js';
import { icon } from '../icons.js';

export const BROWSE = {
  trending: { title: 'Trending', icon: 'trending' },
  music: { title: 'Music', icon: 'music' },
  gaming: { title: 'Gaming', icon: 'gaming' },
  news: { title: 'News', icon: 'news' },
  sports: { title: 'Sports', icon: 'sports' },
  live: { title: 'Live', icon: 'live' },
  shorts: { title: 'Shorts', icon: 'shorts' },
  film: { title: 'Film & Animation', icon: 'film' },
  tech: { title: 'Science & Technology', icon: 'tech' },
  comedy: { title: 'Comedy', icon: 'comedy' },
  entertainment: { title: 'Entertainment', icon: 'entertainment' },
};

export function browseLoader(kind) {
  if (kind === 'live') return (next) => api().live(next);
  if (kind === 'shorts') return (next) => api().shorts(next);
  return (next) => api().trending(kind, next);
}

export function continueItems() {
  return history
    .all()
    .filter((h) => h.duration && h.position > 15 && h.position < h.duration * 0.92)
    .slice(0, 30);
}

/** Videos from channels you watch or follow, newest first, unwatched only. */
export async function recommended() {
  const seen = new Set(history.all().map((h) => h.id));
  const channels = [];
  for (const h of history.all()) {
    if (h.channelId && !channels.includes(h.channelId)) channels.push(h.channelId);
    if (channels.length >= 6) break;
  }
  const s = subs.all();
  for (let i = 0; i < 4 && s.length; i++) {
    const c = s[Math.floor(Math.random() * s.length)].id;
    if (!channels.includes(c)) channels.push(c);
  }
  if (!channels.length) return [];
  const vids = await api().feed(channels, 6);
  const fresh = vids.filter((v) => !seen.has(v.id));
  for (let i = fresh.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [fresh[i], fresh[j]] = [fresh[j], fresh[i]];
  }
  return fresh.slice(0, 40);
}

function sectionRow(key) {
  const online = hasBackend();
  const ui = getSettings().ui;
  switch (key) {
    case 'continue': {
      const items = continueItems();
      return items.length ? staticRow(HOME_SECTIONS.continue, items, { filter: false, more: () => go('#/history') }) : null;
    }
    case 'subscriptions': {
      const list = subs.all();
      if (!online || !list.length) return null;
      return row({ title: 'Subscriptions', load: async () => ({ items: (await api().feed(list.map((c) => c.id))).slice(0, 40), next: null }), more: () => go('#/subscriptions') });
    }
    case 'recommended':
      if (!online || (!history.all().length && !subs.all().length)) return null;
      return row({ title: 'Recommended', load: async () => ({ items: await recommended(), next: null }) });
    case 'watchlater': {
      const p = playlists.get(WATCH_LATER);
      return p?.videos.length ? staticRow('Watch later', p.videos, { filter: false, ctx: { listId: 'local:' + WATCH_LATER, listTitle: 'Watch later' }, more: () => go(`#/playlist/local/${WATCH_LATER}`) }) : null;
    }
    case 'playlists': {
      const items = [
        ...playlists.all().map((p) => ({ type: 'playlist', local: true, id: p.id, title: p.name, count: p.videos.length, thumb: p.videos[0]?.thumb || '' })),
        ...saved.all(),
      ];
      return items.length > 1 || items[0]?.count ? staticRow('Playlists', items, { filter: false, more: () => go('#/library') }) : null;
    }
    case 'shorts':
      if (!online || ui.hideShorts) return null;
      return row({ title: 'Shorts', load: browseLoader('shorts'), filter: false, ctx: { onOpen: openShort, listTitle: 'Shorts' }, more: () => go('#/shorts') });
    default:
      if (!online || !BROWSE[key]) return null;
      return row({ title: BROWSE[key].title, load: browseLoader(key), more: () => go(`#/browse/${key}`) });
  }
}

export default function homeView({ root }) {
  root.classList.add('home');
  if (!hasBackend()) {
    const hero = el(`<section class="hero">
      <div class="hero-text"><h1>Welcome to SmartTube Web</h1>
      <p>Connect a video source to browse, search and play videos: your own free relay (no API key), a YouTube Data API key, or an Invidious server. Your library, history and subscriptions stay on this device.</p>
      <div class="actions"><button class="btn focusable" data-autofocus>${icon('settings')}<span>Set up a video source</span></button>
      <button class="btn ghost focusable" data-search>${icon('search')}<span>Search</span></button></div></div></section>`);
    hero.querySelector('[data-autofocus]').addEventListener('click', () => go('#/settings/source'));
    hero.querySelector('[data-search]').addEventListener('click', () => go('#/search'));
    root.appendChild(hero);
  }
  let count = 0;
  for (const key of getSettings().ui.sections) {
    const r = sectionRow(key);
    if (r) {
      root.appendChild(r);
      count++;
    }
  }
  if (!count && hasBackend()) {
    root.appendChild(emptyState({ title: 'Your home screen is empty', text: 'Turn on some sections in Settings › Home screen.', action: () => go('#/settings/ui'), actionLabel: 'Open Settings', icon: 'home' }));
  }
  // Local rows change often; rebuild them when coming back to Home.
  return {
    show() {
      root.querySelectorAll('.row').forEach((r) => {
        const title = r.querySelector('h2')?.textContent;
        if (['Continue watching', 'Watch later', 'Playlists'].includes(title)) {
          const key = { 'Continue watching': 'continue', 'Watch later': 'watchlater', Playlists: 'playlists' }[title];
          const fresh = sectionRow(key);
          const hadFocus = r.contains(document.activeElement);
          if (fresh && !hadFocus) r.replaceWith(fresh);
          else if (!fresh && !hadFocus) r.remove();
        }
      });
    },
  };
}

export function pageHeader(title, ic, extra = '') {
  return el(`<header class="page-head">${ic ? icon(ic) : ''}<h1>${esc(title)}</h1>${extra}</header>`);
}
