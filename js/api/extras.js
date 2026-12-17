// Community services that SmartTube integrates: SponsorBlock, DeArrow, Return YouTube Dislike.
// Plus the optional Google sign-in used to import an account's subscriptions.

import { getSettings } from '../store.js';
import { sha256Hex } from '../util.js';
import { cached } from './cache.js';

const SB = 'https://sponsor.ajay.app';

/** SponsorBlock segments, fetched with a hash prefix so the server does not learn the video id. */
export async function sponsorSegments(videoId) {
  const s = getSettings().sponsorblock;
  if (!s.enabled) return [];
  const cats = Object.entries(s.categories)
    .filter(([, a]) => a !== 'off')
    .map(([c]) => c);
  if (!cats.length) return [];
  const q = `categories=${encodeURIComponent(JSON.stringify(cats))}&actionTypes=${encodeURIComponent(JSON.stringify(['skip', 'mute', 'poi']))}`;
  try {
    const hash = await sha256Hex(videoId);
    let segs;
    if (hash) {
      const res = await fetch(`${SB}/api/skipSegments/${hash.slice(0, 4)}?${q}`);
      if (res.status === 404) return [];
      const all = await res.json();
      segs = all.find((v) => v.videoID === videoId)?.segments || [];
    } else {
      const res = await fetch(`${SB}/api/skipSegments?videoID=${videoId}&${q}`);
      if (res.status === 404) return [];
      segs = await res.json();
    }
    return segs
      .map((x) => ({ start: x.segment[0], end: x.segment[1], category: x.category, action: x.actionType, uuid: x.UUID }))
      .filter((x) => x.category === 'poi_highlight' || x.end - x.start >= (s.minDuration || 0))
      .sort((a, b) => a.start - b.start);
  } catch {
    return [];
  }
}

const brandingCache = new Map();
let brandingActive = 0;
const brandingQueue = [];

function runBranding() {
  while (brandingActive < 4 && brandingQueue.length) {
    const job = brandingQueue.shift();
    brandingActive++;
    job().finally(() => {
      brandingActive--;
      runBranding();
    });
  }
}

/** DeArrow crowd-sourced titles and thumbnails. */
export function dearrow(videoId) {
  if (brandingCache.has(videoId)) return brandingCache.get(videoId);
  const p = new Promise((resolve) => {
    brandingQueue.push(async () => {
      try {
        const res = await fetch(`${SB}/api/branding?videoID=${videoId}`);
        if (!res.ok) return resolve(null);
        const b = await res.json();
        const title = b.titles?.find((t) => !t.original && (t.locked || t.votes >= 0))?.title?.replace(/(^|\s)>(\S)/g, '$1$2');
        const th = b.thumbnails?.find((t) => !t.original && (t.locked || t.votes >= 0));
        const thumb = th?.timestamp != null ? `https://dearrow-thumb.ajay.app/api/v1/getThumbnail?videoID=${videoId}&time=${th.timestamp}` : null;
        resolve(title || thumb ? { title, thumb } : null);
      } catch {
        resolve(null);
      }
    });
    runBranding();
  });
  brandingCache.set(videoId, p);
  return p;
}

/** Like/dislike estimates from Return YouTube Dislike. */
export function dislikes(videoId) {
  if (!getSettings().ryd) return Promise.resolve(null);
  return cached(`ryd:${videoId}`, 900, async () => {
    const res = await fetch(`https://returnyoutubedislikeapi.com/votes?videoId=${videoId}`);
    if (!res.ok) return null;
    return res.json();
  }).catch(() => null);
}

/** Google Identity Services token flow for a read-only YouTube scope. */
export async function googleSignIn() {
  const clientId = getSettings().oauthClientId.trim();
  if (!clientId) throw new Error('Add an OAuth client ID in Settings first.');
  if (!window.google?.accounts?.oauth2) {
    await new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.onload = resolve;
      s.onerror = () => reject(new Error('Could not load Google sign-in.'));
      document.head.appendChild(s);
    });
  }
  return new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: 'https://www.googleapis.com/auth/youtube.readonly',
      callback: (r) => (r.error ? reject(new Error(r.error_description || r.error)) : resolve(r.access_token)),
      error_callback: (e) => reject(new Error(e?.message || 'Sign-in was cancelled.')),
    });
    client.requestAccessToken();
  });
}
