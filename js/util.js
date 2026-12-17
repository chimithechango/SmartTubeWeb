// Small shared helpers: formatting, escaping, timing and DOM construction.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
}

/** Build a single element from an HTML string. */
export function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export function debounce(fn, ms) {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

export function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

/** ISO-8601 duration (PT1H2M3S, P1DT2H) to seconds. */
export function parseISODuration(iso) {
  if (!iso) return null;
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(iso);
  if (!m) return null;
  const [, d, h, mi, s] = m.map((x) => Number(x || 0));
  return d * 86400 + h * 3600 + mi * 60 + s;
}

/** Seconds to 1:02:03 / 2:03. */
export function fmtTime(sec) {
  if (sec == null || !isFinite(sec)) return '';
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** "1:02:03" or "2:03" to seconds. */
export function parseTimestamp(str) {
  const parts = str.split(':').map(Number);
  if (parts.some(isNaN)) return null;
  return parts.reduce((acc, p) => acc * 60 + p, 0);
}

export function fmtCount(n) {
  if (n == null || n === '' || isNaN(n)) return '';
  n = Number(n);
  if (n >= 1e9) return (n / 1e9).toFixed(n >= 1e10 ? 0 : 1).replace(/\.0$/, '') + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'K';
  return String(n);
}

export function fmtViews(n, live) {
  if (n == null || n === '') return '';
  return `${fmtCount(n)} ${live ? 'watching' : n == 1 ? 'view' : 'views'}`;
}

/**
 * A date from an API (Unix seconds or milliseconds, or text) as an ISO string, or null when it
 * isn't a real date. Never throws: Safari throws "Invalid Date" for a bad date's toISOString().
 */
export function isoDate(v) {
  if (v == null || v === '') return null;
  let t = typeof v === 'number' ? v : /^\d+(\.\d+)?$/.test(String(v).trim()) ? Number(v) : Date.parse(v);
  if (!Number.isFinite(t) || t <= 0) return null;
  if (t < 1e11) t *= 1000; // seconds
  const d = new Date(t);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

export function timeAgo(date) {
  if (!date) return '';
  const t = typeof date === 'number' ? date : Date.parse(date);
  if (isNaN(t)) return typeof date === 'string' ? date : '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  const units = [
    [31536000, 'year'],
    [2592000, 'month'],
    [604800, 'week'],
    [86400, 'day'],
    [3600, 'hour'],
    [60, 'minute'],
  ];
  for (const [u, name] of units) {
    if (s >= u) {
      const v = Math.floor(s / u);
      return `${v} ${name}${v > 1 ? 's' : ''} ago`;
    }
  }
  return 'just now';
}

/** Run async fn over items with limited concurrency. */
export async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      try {
        out[idx] = await fn(items[idx], idx);
      } catch (e) {
        out[idx] = undefined;
      }
    }
  });
  await Promise.all(workers);
  return out;
}

export function chunk(arr, n) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

let jsonpSeq = 0;
/** JSONP request, used for endpoints that do not send CORS headers. */
export function jsonp(url, param = 'callback', timeout = 8000) {
  return new Promise((resolve, reject) => {
    const name = `__stjsonp${++jsonpSeq}`;
    const s = document.createElement('script');
    const done = () => {
      delete window[name];
      s.remove();
      clearTimeout(timer);
    };
    const timer = setTimeout(() => {
      done();
      reject(new Error('Request timed out'));
    }, timeout);
    window[name] = (data) => {
      done();
      resolve(data);
    };
    s.onerror = () => {
      done();
      reject(new Error('Request failed'));
    };
    s.src = `${url}${url.includes('?') ? '&' : '?'}${param}=${name}`;
    document.head.appendChild(s);
  });
}

export async function sha256Hex(text) {
  if (!crypto?.subtle) return null;
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Find "0:00 Intro" style chapter lines in a description. */
export function parseChapters(description, duration) {
  if (!description) return [];
  const re = /^\s*[\[(]?((?:\d{1,2}:)?\d{1,2}:\d{2})[\])]?\s*[-–—:|•]?\s*(.+?)\s*$/;
  const out = [];
  for (const line of description.split('\n')) {
    const m = re.exec(line);
    if (!m) continue;
    const t = parseTimestamp(m[1]);
    if (t == null) continue;
    if (out.length && t <= out[out.length - 1].start) continue;
    out.push({ start: t, title: m[2] });
  }
  if (out.length < 2 || out[0].start !== 0) return [];
  out.forEach((c, i) => (c.end = i + 1 < out.length ? out[i + 1].start : duration || null));
  return out;
}

/** Turn plain text into safe HTML with links and focusable timestamps. */
export function linkify(text) {
  return esc(text)
    .replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" target="_blank" rel="noopener" class="focusable" tabindex="0">${u}</a>`)
    .replace(/(^|[\s(])((?:\d{1,2}:)?\d{1,2}:\d{2})(?=[\s).,]|$)/gm, (all, pre, ts) => {
      const t = parseTimestamp(ts);
      return `${pre}<button class="ts focusable" data-seek="${t}">${ts}</button>`;
    })
    .replace(/\n/g, '<br>');
}

export function downloadFile(name, text, type = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}

export function pickFile(accept) {
  return new Promise((resolve) => {
    const i = document.createElement('input');
    i.type = 'file';
    i.accept = accept;
    i.onchange = () => resolve(i.files[0] || null);
    i.click();
  });
}

export function parseQuery(str) {
  return Object.fromEntries(new URLSearchParams(str || ''));
}

export function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}
