// Everything the app remembers lives in localStorage, so it works with no account.

import { uid } from './util.js';

const PREFIX = 'stw.';
const listeners = new Set();

function read(key, fallback) {
  try {
    const v = localStorage.getItem(PREFIX + key);
    return v == null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch (e) {
    console.warn('Storage full or unavailable', e);
  }
  listeners.forEach((fn) => fn(key));
}

export function onChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const SB_CATEGORIES = {
  sponsor: { label: 'Sponsor', color: '#00d400' },
  selfpromo: { label: 'Unpaid/Self promotion', color: '#ffff00' },
  interaction: { label: 'Interaction reminder', color: '#cc00ff' },
  intro: { label: 'Intermission/Intro', color: '#00ffff' },
  outro: { label: 'Endcards/Credits', color: '#0202ed' },
  preview: { label: 'Preview/Recap', color: '#008fd6' },
  music_offtopic: { label: 'Non-music section', color: '#ff9900' },
  filler: { label: 'Filler tangent', color: '#7300ff' },
  poi_highlight: { label: 'Highlight', color: '#ff1684' },
};

export const PLAYER_BUTTONS = {
  prev: 'Previous',
  rewind: 'Rewind',
  play: 'Play/Pause',
  forward: 'Fast forward',
  next: 'Next',
  repeat: 'Repeat mode',
  speed: 'Speed',
  quality: 'Quality',
  captions: 'Subtitles',
  like: 'Likes / dislikes',
  subscribe: 'Subscribe',
  playlist: 'Add to playlist',
  later: 'Watch later',
  info: 'Description',
  chapters: 'Chapters',
  comments: 'Comments',
  chat: 'Live chat',
  sponsor: 'SponsorBlock',
  sleep: 'Sleep timer',
  screen: 'Screen off',
  pip: 'Picture-in-picture',
  fullscreen: 'Fullscreen',
  more: 'More',
};

export const HOME_SECTIONS = {
  continue: 'Continue watching',
  subscriptions: 'Subscriptions',
  recommended: 'Recommended',
  trending: 'Trending',
  music: 'Music',
  gaming: 'Gaming',
  news: 'News',
  sports: 'Sports',
  live: 'Live',
  shorts: 'Shorts',
  film: 'Film & Animation',
  tech: 'Science & Technology',
  comedy: 'Comedy',
  entertainment: 'Entertainment',
  watchlater: 'Watch later',
  playlists: 'Playlists',
};

const DEFAULTS = {
  backend: 'innertube', // 'innertube' (own relay, no key), 'youtube' (Data API v3) or 'invidious'
  apiKey: '',
  proxyUrl: '',
  invidiousInstance: '',
  oauthClientId: '',
  region: 'US',
  lang: 'en',
  player: {
    engine: 'auto', // auto | embed | native
    nocookie: true,
    quality: 'auto',
    speed: 1,
    autoplay: true,
    repeat: 'off', // off | one | list
    captions: false,
    captionsLang: 'en',
    resume: true,
    seekStep: 10,
    osdTimeout: 4,
    volume: 100,
    buttons: Object.keys(PLAYER_BUTTONS).filter((b) => !['sleep', 'screen', 'pip'].includes(b)),
    endScreen: true,
  },
  sponsorblock: {
    enabled: true,
    markers: true,
    minDuration: 0,
    categories: {
      sponsor: 'skip',
      selfpromo: 'skip',
      interaction: 'skip',
      intro: 'notify',
      outro: 'notify',
      preview: 'off',
      music_offtopic: 'skip',
      filler: 'off',
      poi_highlight: 'notify',
    },
  },
  dearrow: { titles: false, thumbs: false },
  ryd: true,
  ui: {
    theme: 'dark',
    scale: 1,
    hideShorts: false,
    hideWatched: false,
    hideUpcoming: false,
    keywordFilter: '',
    sections: ['continue', 'subscriptions', 'recommended', 'trending', 'music', 'gaming', 'news', 'live', 'shorts', 'watchlater'],
    pauseHistory: false,
    pauseSearchHistory: false,
    screensaver: 5,
    clock: true,
    animations: true,
  },
};

function merge(base, over) {
  if (Array.isArray(base) || typeof base !== 'object' || base === null) return over === undefined ? base : over;
  const out = { ...base };
  for (const k of Object.keys(over || {})) out[k] = k in base ? merge(base[k], over[k]) : over[k];
  return out;
}

let settings = merge(DEFAULTS, read('settings', {}));

export function getSettings() {
  return settings;
}

/** Update settings with a dotted path: set('player.speed', 1.5). */
export function setSetting(path, value) {
  const keys = path.split('.');
  const next = structuredClone(settings);
  let o = next;
  for (const k of keys.slice(0, -1)) o = o[k];
  o[keys.at(-1)] = value;
  settings = next;
  write('settings', settings);
}

export function resetSettings() {
  settings = structuredClone(DEFAULTS);
  write('settings', settings);
}

export function hasBackend() {
  if (settings.backend === 'innertube') return !!settings.proxyUrl;
  return settings.backend === 'invidious' ? !!settings.invidiousInstance : !!settings.apiKey;
}

/** Keep only what is needed to show a card again later. */
export function slimVideo(v) {
  return {
    type: 'video',
    id: v.id,
    title: v.title,
    channelTitle: v.channelTitle,
    channelId: v.channelId,
    thumb: v.thumb,
    duration: v.duration,
    views: v.views,
    published: v.published,
    isLive: v.isLive,
  };
}

// ----- Subscriptions -----
export const subs = {
  all: () => read('subs', []),
  has: (id) => read('subs', []).some((c) => c.id === id),
  add(ch) {
    const list = read('subs', []).filter((c) => c.id !== ch.id);
    list.push({ id: ch.id, title: ch.title, thumb: ch.thumb || '' });
    list.sort((a, b) => a.title.localeCompare(b.title));
    write('subs', list);
  },
  addMany(chs) {
    const map = new Map(read('subs', []).map((c) => [c.id, c]));
    for (const ch of chs) if (ch.id && !map.has(ch.id)) map.set(ch.id, { id: ch.id, title: ch.title || ch.id, thumb: ch.thumb || '' });
    const list = [...map.values()].sort((a, b) => a.title.localeCompare(b.title));
    write('subs', list);
    return list.length;
  },
  remove(id) {
    write('subs', read('subs', []).filter((c) => c.id !== id));
  },
  toggle(ch) {
    if (subs.has(ch.id)) {
      subs.remove(ch.id);
      return false;
    }
    subs.add(ch);
    return true;
  },
};

// ----- Watch history with resume positions -----
const HISTORY_MAX = 3000;
export const history = {
  all: () => read('history', []),
  get: (id) => read('history', []).find((h) => h.id === id),
  record(video, position, duration) {
    if (settings.ui.pauseHistory) return;
    const list = read('history', []);
    const i = list.findIndex((h) => h.id === video.id);
    const prev = i >= 0 ? list.splice(i, 1)[0] : null;
    list.unshift({
      ...(prev || {}),
      ...slimVideo(video),
      duration: duration || video.duration || prev?.duration,
      position: position ?? prev?.position ?? 0,
      watchedAt: Date.now(),
    });
    write('history', list.slice(0, HISTORY_MAX));
  },
  setPosition(id, position, duration) {
    if (settings.ui.pauseHistory) return;
    const list = read('history', []);
    const h = list.find((x) => x.id === id);
    if (!h) return;
    h.position = position;
    if (duration) h.duration = duration;
    write('history', list);
  },
  markWatched(video) {
    const d = video.duration || 1;
    history.record(video, d, d);
  },
  remove(id) {
    write('history', read('history', []).filter((h) => h.id !== id));
  },
  clear() {
    write('history', []);
  },
  progress(id) {
    const h = read('history', []).find((x) => x.id === id);
    if (!h || !h.duration) return h ? 0 : null;
    return Math.min(1, (h.position || 0) / h.duration);
  },
};

// Cached progress lookup for cards, rebuilt when history changes.
let progressCache = null;
onChange((k) => {
  if (k === 'history') progressCache = null;
});
export function progressOf(id) {
  if (!progressCache) {
    progressCache = new Map();
    for (const h of read('history', [])) progressCache.set(h.id, h.duration ? Math.min(1, (h.position || 0) / h.duration) : 0);
  }
  return progressCache.has(id) ? progressCache.get(id) : null;
}

// ----- Local playlists (Watch later is a fixed one) -----
export const WATCH_LATER = 'watchlater';
export const playlists = {
  all() {
    const list = read('playlists', null);
    if (list) return list;
    const init = [{ id: WATCH_LATER, name: 'Watch later', videos: [], created: Date.now() }];
    write('playlists', init);
    return init;
  },
  get: (id) => playlists.all().find((p) => p.id === id),
  create(name) {
    const list = playlists.all();
    const p = { id: uid(), name, videos: [], created: Date.now() };
    list.push(p);
    write('playlists', list);
    return p;
  },
  rename(id, name) {
    const list = playlists.all();
    const p = list.find((x) => x.id === id);
    if (p) p.name = name;
    write('playlists', list);
  },
  delete(id) {
    if (id === WATCH_LATER) return;
    write('playlists', playlists.all().filter((p) => p.id !== id));
  },
  has: (id, videoId) => !!playlists.get(id)?.videos.some((v) => v.id === videoId),
  add(id, video) {
    const list = playlists.all();
    const p = list.find((x) => x.id === id);
    if (!p || p.videos.some((v) => v.id === video.id)) return false;
    p.videos.unshift(slimVideo(video));
    write('playlists', list);
    return true;
  },
  addMany(id, videos) {
    const list = playlists.all();
    const p = list.find((x) => x.id === id);
    if (!p) return;
    const seen = new Set(p.videos.map((v) => v.id));
    for (const v of videos) if (!seen.has(v.id)) p.videos.push(slimVideo(v));
    write('playlists', list);
  },
  remove(id, videoId) {
    const list = playlists.all();
    const p = list.find((x) => x.id === id);
    if (p) p.videos = p.videos.filter((v) => v.id !== videoId);
    write('playlists', list);
  },
  move(id, videoId, delta) {
    const list = playlists.all();
    const p = list.find((x) => x.id === id);
    if (!p) return;
    const i = p.videos.findIndex((v) => v.id === videoId);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= p.videos.length) return;
    [p.videos[i], p.videos[j]] = [p.videos[j], p.videos[i]];
    write('playlists', list);
  },
  toggle(id, video) {
    if (playlists.has(id, video.id)) {
      playlists.remove(id, video.id);
      return false;
    }
    playlists.add(id, video);
    return true;
  },
};

// ----- Saved (remote) playlists -----
export const saved = {
  all: () => read('savedPlaylists', []),
  has: (id) => read('savedPlaylists', []).some((p) => p.id === id),
  toggle(pl) {
    const list = read('savedPlaylists', []);
    const i = list.findIndex((p) => p.id === pl.id);
    if (i >= 0) list.splice(i, 1);
    else list.unshift({ type: 'playlist', id: pl.id, title: pl.title, thumb: pl.thumb, channelTitle: pl.channelTitle, count: pl.count });
    write('savedPlaylists', list);
    return i < 0;
  },
};

// ----- Blocked channels -----
export const blocked = {
  all: () => read('blocked', []),
  has: (id) => read('blocked', []).some((c) => c.id === id),
  add(ch) {
    const list = read('blocked', []).filter((c) => c.id !== ch.id);
    list.push({ id: ch.id, title: ch.title });
    write('blocked', list);
  },
  remove(id) {
    write('blocked', read('blocked', []).filter((c) => c.id !== id));
  },
};

// ----- Search history -----
export const searches = {
  all: () => read('searches', []),
  add(q) {
    if (settings.ui.pauseSearchHistory || !q.trim()) return;
    const list = read('searches', []).filter((s) => s.toLowerCase() !== q.toLowerCase());
    list.unshift(q);
    write('searches', list.slice(0, 50));
  },
  remove(q) {
    write('searches', read('searches', []).filter((s) => s !== q));
  },
  clear: () => write('searches', []),
};

// ----- Backup -----
const BACKUP_KEYS = ['settings', 'subs', 'history', 'playlists', 'savedPlaylists', 'blocked', 'searches'];
export function exportAll() {
  const data = { app: 'smarttube-web', version: 1, exported: new Date().toISOString() };
  for (const k of BACKUP_KEYS) data[k] = read(k, null);
  return JSON.stringify(data, null, 2);
}

export function importAll(json) {
  const data = typeof json === 'string' ? JSON.parse(json) : json;
  if (data.app !== 'smarttube-web') throw new Error('This file is not a SmartTube Web backup.');
  for (const k of BACKUP_KEYS) if (data[k] != null) write(k, data[k]);
  settings = merge(DEFAULTS, read('settings', {}));
}

export function clearAll() {
  for (const k of BACKUP_KEYS) localStorage.removeItem(PREFIX + k);
  settings = structuredClone(DEFAULTS);
  listeners.forEach((fn) => fn('*'));
}
