// Response cache: in memory plus sessionStorage, with in-flight de-duplication.
// Keeps the YouTube API quota from being spent twice on the same request.

const mem = new Map();
const inflight = new Map();
const SS = 'stw.cache.';

export async function cached(key, ttlSec, fn) {
  if (!key || !ttlSec) return fn();
  const now = Date.now();
  const hit = mem.get(key) || readSession(key);
  if (hit && hit.exp > now) return hit.data;
  if (inflight.has(key)) return inflight.get(key);
  const p = fn()
    .then((data) => {
      const entry = { exp: now + ttlSec * 1000, data };
      mem.set(key, entry);
      writeSession(key, entry);
      return data;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

export function clearCache() {
  mem.clear();
  try {
    for (const k of Object.keys(sessionStorage)) if (k.startsWith(SS)) sessionStorage.removeItem(k);
  } catch {}
}

function readSession(key) {
  try {
    const v = sessionStorage.getItem(SS + key);
    return v ? JSON.parse(v) : null;
  } catch {
    return null;
  }
}

function writeSession(key, entry) {
  try {
    sessionStorage.setItem(SS + key, JSON.stringify(entry));
  } catch {
    // Quota: drop the oldest half of cached entries and move on.
    try {
      const keys = Object.keys(sessionStorage).filter((k) => k.startsWith(SS));
      keys.slice(0, Math.ceil(keys.length / 2)).forEach((k) => sessionStorage.removeItem(k));
    } catch {}
  }
}
