// Picks the configured backend and applies the user's content filters.

import { getSettings, blocked, progressOf } from '../store.js';
import { youtube } from './youtube.js';
import { invidious } from './invidious.js';
import { innertube } from './innertube.js';
import { jsonp } from '../util.js';

export function api() {
  const b = getSettings().backend;
  return b === 'innertube' ? innertube : b === 'invidious' ? invidious : youtube;
}

/** Hide shorts, watched videos, blocked channels and keyword matches, as set in Settings. */
export function filterItems(items, { keepShorts = false, keepWatched = false } = {}) {
  const ui = getSettings().ui;
  const blockedIds = new Set(blocked.all().map((c) => c.id));
  const words = ui.keywordFilter
    .split(',')
    .map((w) => w.trim().toLowerCase())
    .filter(Boolean);
  return items.filter((i) => {
    if (!i || !i.id) return false;
    if (i.channelId && blockedIds.has(i.channelId)) return false;
    if (i.type === 'channel' && blockedIds.has(i.id)) return false;
    if (i.type !== 'video') return true;
    if (!keepShorts && ui.hideShorts && isShort(i)) return false;
    if (!keepWatched && ui.hideWatched && (progressOf(i.id) ?? 0) > 0.9) return false;
    if (ui.hideUpcoming && i.isUpcoming) return false;
    if (words.length) {
      const t = (i.title + ' ' + i.channelTitle).toLowerCase();
      if (words.some((w) => t.includes(w))) return false;
    }
    return true;
  });
}

export function isShort(v) {
  return !!v.short || (v.duration && v.duration <= 60 && !v.isLive) || /#shorts?\b/i.test(v.title || '');
}

export async function suggestions(q) {
  if (!q.trim()) return [];
  const s = getSettings();
  try {
    const data = await jsonp(`https://suggestqueries-clients6.youtube.com/complete/search?client=youtube&ds=yt&hl=${encodeURIComponent(s.lang)}&gl=${encodeURIComponent(s.region)}&q=${encodeURIComponent(q)}`);
    return (data?.[1] || []).map((x) => (Array.isArray(x) ? x[0] : x)).slice(0, 10);
  } catch {
    if (s.backend === 'invidious') return invidious.suggestions(q).catch(() => []);
    return [];
  }
}
