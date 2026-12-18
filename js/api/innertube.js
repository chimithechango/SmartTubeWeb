// YouTube's internal API ("InnerTube"), reached through the user's own relay (worker/worker.js),
// because browsers block it from other sites. No API key and no daily quota.
// The responses are YouTube's page data; the mappers below turn its renderers into app items.

import { getSettings } from '../store.js';
import { pool, isoDate } from '../util.js';
import { cached } from './cache.js';
import { ApiError } from './youtube.js';

const CLIENT = { clientName: 'WEB', clientVersion: '2.20261216.00.00' };

// YouTube's own topic channels, used for the category pages (YouTube has no Trending page any more).
const DEST = {
  music: 'UC-9-kyTW8ZkZNDHQJ6FgpwQ',
  gaming: 'UCOpNcN46UbXVtpKMrmU4Abg',
  news: 'UCYfdidRxbB8Qhf0Nx7ioOYw',
  sports: 'UCEgdi0XIXXZ-qJOFPf4JSKw',
  live: 'UC4R8DWoMoI7CAwX8_LjQHig',
};
const SEARCH_FOR = { film: 'movie trailer', tech: 'technology', comedy: 'comedy', entertainment: 'entertainment' };
const TAB_PARAMS = {
  videos: 'EgZ2aWRlb3PyBgQKAjoA',
  shorts: 'EgZzaG9ydHPyBgUKA5oBAA%3D%3D',
  live: 'EgdzdHJlYW1z8gYECgJ6AA%3D%3D',
  playlists: 'EglwbGF5bGlzdHPyBgQKAkIA',
  search: 'EgZzZWFyY2jyBgQKAloA',
};

export function relayBase() {
  let b = (getSettings().proxyUrl || '').trim().replace(/\/+$/, '');
  if (b && !/^https?:\/\//.test(b)) b = 'https://' + b;
  return b;
}

async function call(endpoint, body) {
  const s = getSettings();
  const base = relayBase();
  if (!base) throw new ApiError('Add your relay address in Settings › Video source.', 'setup');
  const payload = { context: { client: { ...CLIENT, hl: s.lang, gl: s.region } }, ...body };
  let res;
  try {
    res = await fetch(`${base}/youtubei/v1/${endpoint}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  } catch {
    throw new ApiError(`Could not reach the relay at ${base}. Check the address, and that the Worker is deployed.`, 'network');
  }
  const data = await res.json().catch(() => null);
  if (res.status === 403 && data?.error?.message?.includes('ALLOWED_ORIGINS')) throw new ApiError(`The relay does not allow this site (${location.origin}). Add it to the Worker's ALLOWED_ORIGINS.`, 403);
  if (!res.ok || !data) throw new ApiError(data?.error?.message ? `YouTube: ${data.error.message}` : `The relay answered with an error (${res.status}).`, res.status);
  return data;
}

// ---------- Small helpers ----------
const txt = (t) => (t == null ? '' : typeof t === 'string' ? t : t.simpleText ?? t.content ?? (t.runs ? t.runs.map((r) => r.text).join('') : ''));

/** Find every value under `key` (not descending into matches). */
function findAll(o, key, out = []) {
  if (Array.isArray(o)) for (const x of o) findAll(x, key, out);
  else if (o && typeof o === 'object') {
    for (const k in o) {
      if (k === key) out.push(o[k]);
      else findAll(o[k], key, out);
    }
  }
  return out;
}
const find = (o, key) => findAll(o, key)[0];

/** "1.8B views", "13M", "1,234 watching", "No views" → number (English digits and K/M/B). */
export function parseCount(s) {
  s = txt(s).trim();
  if (!s) return null;
  if (/^no\b/i.test(s)) return 0;
  const m = s.replace(/,/g, '').match(/([\d.]+)\s*([KMB])?/i);
  if (!m) return null;
  const n = parseFloat(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] || '').toLowerCase()] || 1);
  return Number.isFinite(n) ? Math.round(n) : null;
}

/** "1:02:03" → 3723 */
function parseDuration(s) {
  s = txt(s).trim();
  if (!/^\d+(:\d+)+$/.test(s)) return null;
  return s.split(':').reduce((a, x) => a * 60 + Number(x), 0);
}

const UNIT = { s: 1, sec: 1, second: 1, m: 60, min: 60, minute: 60, h: 3600, hr: 3600, hour: 3600, d: 86400, day: 86400, w: 604800, wk: 604800, week: 604800, mo: 2592000, month: 2592000, y: 31536000, yr: 31536000, year: 31536000 };
/** "9 hours ago", "16y ago", "Streamed 2 days ago" → approximate ISO date (English only). */
export function parseRelative(s) {
  const m = txt(s).match(/(\d+)\s*(mo|months?|y|yrs?|years?|w|wks?|weeks?|d|days?|h|hrs?|hours?|m|mins?|minutes?|s|secs?|seconds?)\b/i);
  if (!m) return null;
  const unit = m[2].toLowerCase().replace(/s$/, '');
  const sec = UNIT[unit] ?? UNIT[unit.replace(/s$/, '')];
  return sec ? isoDate(Date.now() - Number(m[1]) * sec * 1000) : null;
}

const vthumb = (id) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
const abs = (u) => (u?.startsWith('//') ? 'https:' + u : u || '');
const lastThumb = (t) => abs((t?.thumbnails || t?.sources || []).at(-1)?.url);
const browseIdOf = (o) => find(o, 'browseEndpoint')?.browseId || '';

// ---------- Renderer → item mappers ----------
function fromVideoRenderer(v) {
  const owner = v.ownerText || v.shortBylineText || v.longBylineText;
  const badges = JSON.stringify(v.badges || []) + JSON.stringify(v.thumbnailOverlays || []);
  const isLive = /LIVE_NOW|"LIVE"|BADGE_STYLE_TYPE_LIVE/.test(badges);
  const lengthText = v.lengthText || find(v.thumbnailOverlays, 'thumbnailOverlayTimeStatusRenderer')?.text;
  return {
    type: 'video',
    id: v.videoId,
    title: txt(v.title),
    channelTitle: txt(owner),
    channelId: browseIdOf(owner),
    channelThumb: lastThumb(find(v.channelThumbnailSupportedRenderers, 'thumbnail')),
    thumb: vthumb(v.videoId),
    duration: parseDuration(lengthText),
    views: parseCount(v.viewCountText),
    publishedText: txt(v.publishedTimeText),
    published: parseRelative(v.publishedTimeText),
    isLive,
    isUpcoming: !!v.upcomingEventData,
  };
}

function fromVideoCard(v) {
  const [views, when] = txt(v.metadataText).split(/\s+·\s+/);
  return {
    type: 'video',
    id: v.videoId,
    title: txt(v.title),
    channelTitle: txt(v.bylineText),
    channelId: browseIdOf(v.bylineText),
    thumb: vthumb(v.videoId),
    duration: parseDuration(v.lengthText),
    views: parseCount(views),
    publishedText: when || '',
    published: parseRelative(when),
  };
}

function fromLockup(l, ctx) {
  const meta = l.metadata?.lockupMetadataViewModel || {};
  const rows = (find(meta, 'contentMetadataViewModel')?.metadataRows || []).map((r) => (r.metadataParts || []).map((p) => txt(p.text)));
  const badges = findAll(l.contentImage, 'thumbnailBadgeViewModel').map((b) => b.text || '');
  const title = txt(meta.title);
  const id = l.contentId;
  const type = l.contentType || '';
  // Channel: an avatar link, or a row of its own above the stats.
  const channelId = browseIdOf(meta.image) || ctx.channelId || '';
  const statsRow = rows.length > 1 ? rows[rows.length - 1] : rows[0] || [];
  const channelTitle = rows.length > 1 ? rows[0][0] : ctx.channelTitle || '';
  if (type.endsWith('_VIDEO')) {
    const live = badges.some((b) => /^live$/i.test(b)) || statsRow.some((p) => /watching/i.test(p));
    const when = statsRow.find((p) => /ago|streamed|premiered/i.test(p)) || '';
    return {
      type: 'video',
      id,
      title,
      channelTitle,
      channelId,
      thumb: vthumb(id),
      duration: parseDuration(badges.find((b) => /^\d+(:\d+)+$/.test(b))),
      views: parseCount(statsRow[0]),
      publishedText: when,
      published: parseRelative(when),
      isLive: live,
      isUpcoming: badges.some((b) => /upcoming|premiere/i.test(b)),
    };
  }
  if (/PLAYLIST|ALBUM|PODCAST|STATION/.test(type)) {
    if (/^RD(?!CLAK)/.test(id)) return null; // personal mixes can't be opened as a playlist
    return {
      type: 'playlist',
      id,
      title,
      channelTitle: rows[0]?.[0] && !/playlist|mix|updated/i.test(rows[0][0]) ? rows[0][0] : '',
      channelId,
      thumb: abs(find(l.contentImage, 'sources')?.[0]?.url),
      count: parseCount(badges.find((b) => /\d/.test(b))),
    };
  }
  return null;
}

function fromShortsLockup(s) {
  const id = find(s.onTap, 'reelWatchEndpoint')?.videoId || String(s.entityId || '').replace(/^shorts-shelf-item-/, '');
  if (!id) return null;
  const o = s.overlayMetadata || {};
  const sub = txt(o.secondaryText) || (o.secondRow?.metadataParts || []).map((p) => txt(p.text)).join(' · ');
  const [views, when] = sub.split(/\s+·\s+/);
  return { type: 'video', id, title: txt(o.primaryText), channelTitle: '', channelId: '', thumb: vthumb(id), short: true, views: parseCount(views), publishedText: when || '', published: parseRelative(when) };
}

function fromChannelRenderer(c) {
  // YouTube puts the @handle in subscriberCountText and the subscriber count in videoCountText.
  const texts = [txt(c.subscriberCountText), txt(c.videoCountText)];
  return {
    type: 'channel',
    id: c.channelId,
    title: txt(c.title),
    thumb: lastThumb(c.thumbnail),
    subs: parseCount(texts.find((t) => /subscriber/i.test(t))),
    handle: texts.find((t) => t.startsWith('@')) || '',
  };
}

function fromPlaylistRenderer(p) {
  return {
    type: 'playlist',
    id: p.playlistId,
    title: txt(p.title),
    channelTitle: txt(p.shortBylineText || p.longBylineText),
    channelId: browseIdOf(p.shortBylineText || p.longBylineText),
    thumb: lastThumb(p.thumbnail || p.thumbnails?.[0]),
    count: parseCount(p.videoCount || p.videoCountText),
  };
}

const MAPPERS = {
  videoRenderer: fromVideoRenderer,
  compactVideoRenderer: fromVideoRenderer,
  gridVideoRenderer: fromVideoRenderer,
  playlistVideoRenderer: fromVideoRenderer,
  videoCardRenderer: fromVideoCard,
  lockupViewModel: fromLockup,
  shortsLockupViewModel: fromShortsLockup,
  reelItemRenderer: (r) => ({ type: 'video', id: r.videoId, title: txt(r.headline), thumb: vthumb(r.videoId), short: true, views: parseCount(r.viewCountText), channelTitle: '', channelId: '' }),
  channelRenderer: fromChannelRenderer,
  gridChannelRenderer: fromChannelRenderer,
  playlistRenderer: fromPlaylistRenderer,
  gridPlaylistRenderer: fromPlaylistRenderer,
};
// Parts of a page that hold no list items (or other pages' items).
const SKIP = new Set(['header', 'topbar', 'menu', 'endScreen', 'playerOverlays', 'engagementPanels', 'frameworkUpdates', 'commentRepliesRenderer', 'thumbnailOverlays', 'responseContext']);

// Ads and promotions YouTube can mix into lists and feeds for some viewers and regions.
const AD_KEY = /^(adSlotRenderer|adSlotViewModel|inFeedAdLayoutRenderer|promotedSparkles\w*|promotedVideoRenderer|compactPromotedVideoRenderer|searchPyvRenderer|bannerPromoRenderer|mastheadAdRenderer|brandVideo\w*Renderer|statementBannerRenderer|adsEngagementPanelContentRenderer|playerLegacyDesktopWatchAdsRenderer)$/;
const isAdEntry = (o) => /"(adClientParams|isAd|adSlotRenderer|adSlotViewModel|adLayoutMetadata)"/.test(JSON.stringify(o));

/** Collect list items, in page order, and the last "load more" token from any part of a response. */
function collect(root, ctx = {}) {
  const items = [];
  const seen = new Set();
  let next = null;
  (function walk(o) {
    if (Array.isArray(o)) return o.forEach(walk);
    if (!o || typeof o !== 'object') return;
    for (const k in o) {
      if (SKIP.has(k) || AD_KEY.test(k)) continue;
      const v = o[k];
      if (MAPPERS[k]) {
        let it = null;
        try {
          it = MAPPERS[k](v, ctx);
        } catch (e) {
          console.warn('innertube: could not read', k, e);
        }
        if (it?.id && !seen.has(it.id)) {
          seen.add(it.id);
          if (ctx.channelId && it.type === 'video' && !it.channelId) Object.assign(it, { channelId: ctx.channelId, channelTitle: ctx.channelTitle || '' });
          items.push(it);
        }
      } else if (k === 'continuationItemRenderer' || k === 'continuationItemViewModel') {
        next = find(v, 'continuationCommand')?.token || next;
      } else walk(v);
    }
  })(root);
  return { items, next };
}

/** The part of a response that holds a page's list (first page) or its continuation. */
const listRoot = (d) => d.onResponseReceivedActions || d.onResponseReceivedCommands || d.onResponseReceivedEndpoints || d.contents || d;

async function page(endpoint, body, next, ctx) {
  const d = await call(endpoint, next ? { continuation: next } : body);
  return collect(listRoot(d), ctx);
}

// ---------- Search filters (a small protobuf) ----------
function varint(n) {
  const out = [];
  while (n > 127) {
    out.push((n & 127) | 128);
    n >>>= 7;
  }
  out.push(n);
  return out;
}
const field = (num, n) => [...varint(num << 3), ...varint(n)];
const msg = (num, bytes) => [...varint((num << 3) | 2), ...varint(bytes.length), ...bytes];

export function searchParams(opts = {}) {
  const sort = { rating: 1, date: 2, viewCount: 3 }[opts.sort] || 0;
  const filters = [];
  const date = { hour: 1, today: 2, week: 3, month: 4, year: 5 }[opts.date];
  const type = { video: 1, channel: 2, playlist: 3, movie: 4, shorts: 9 }[opts.type];
  const duration = { short: 1, long: 2, medium: 3 }[opts.duration];
  if (date) filters.push(...field(1, date));
  if (type) filters.push(...field(2, type));
  if (duration) filters.push(...field(3, duration));
  if (opts.live) filters.push(...field(8, 1));
  const bytes = [...(sort ? field(1, sort) : []), ...(filters.length ? msg(2, filters) : [])];
  return bytes.length ? encodeURIComponent(btoa(String.fromCharCode(...bytes))) : undefined;
}

/** Start a Shorts sequence from one short: protobuf { 1: videoId }. */
const seedSequence = (id) => encodeURIComponent(btoa(String.fromCharCode(...msg(1, [...id].map((c) => c.charCodeAt(0))))));

// ---------- Video page ----------
async function watchPage(id) {
  return cached(`it:video:${getSettings().lang}:${id}`, 600, async () => {
    const d = await call('next', { videoId: id });
    const res = d.contents?.twoColumnWatchNextResults;
    if (!res) throw new ApiError('This video is unavailable. It may be private or removed.', 404);
    const primary = find(res.results, 'videoPrimaryInfoRenderer');
    if (!primary) throw new ApiError('This video is unavailable. It may be private or removed.', 404);
    const secondary = find(res.results, 'videoSecondaryInfoRenderer') || {};
    const owner = secondary.owner?.videoOwnerRenderer || {};
    const vc = primary.viewCount?.videoViewCountRenderer || {};
    const isLive = !!vc.isLive;
    const like = find(find(res.results, 'likeButtonViewModel'), 'buttonViewModel');
    const dateText = txt(primary.dateText);
    const published = Date.parse(dateText.replace(/^(premiered|streamed live on|started streaming on|scheduled for)\s+/i, ''));
    const related = collect(res.secondaryResults, {});
    const comments = findAll(res.results, 'itemSectionRenderer').find((s) => s.sectionIdentifier === 'comment-item-section');
    return {
      type: 'video',
      id,
      title: txt(primary.title),
      // Collaborations ("A and B") use attributedTitle and an avatar stack instead.
      channelTitle: txt(owner.title) || txt(owner.attributedTitle),
      channelId: browseIdOf(owner.title) || browseIdOf(owner.navigationEndpoint) || browseIdOf(owner.attributedTitle),
      channelThumb: lastThumb(owner.thumbnail) || abs(find(owner.avatarStack, 'sources')?.at(-1)?.url),
      subsText: txt(owner.subscriberCountText),
      thumb: vthumb(id),
      poster: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      views: parseCount(vc.originalViewCount && vc.originalViewCount !== '0' ? vc.originalViewCount : vc.viewCount),
      likes: parseCount(like?.title),
      published: isoDate(published) || parseRelative(primary.relativeDateText),
      publishedText: txt(primary.relativeDateText) || dateText,
      description: secondary.attributedDescription?.content || '',
      isLive,
      isUpcoming: /scheduled|premieres/i.test(dateText),
      related: related.items.filter((v) => v.type !== 'channel'),
      relatedNext: related.next,
      commentsToken: find(comments, 'continuationCommand')?.token || null,
    };
  });
}

// ---------- Comments ----------
function mapComments(d) {
  const out = [];
  for (const p of findAll(d.frameworkUpdates, 'commentEntityPayload')) {
    const pr = p.properties || {};
    if (pr.replyLevel) continue;
    const a = p.author || {};
    out.push({
      author: a.displayName || '',
      authorThumb: a.avatarThumbnailUrl || '',
      authorChannelId: a.channelId,
      text: pr.content?.content || '',
      likes: parseCount(p.toolbar?.likeCountNotliked),
      published: parseRelative(pr.publishedTime),
      replyCount: parseCount(p.toolbar?.replyCount) || 0,
      replies: [],
    });
  }
  // The token for the next page is the last item of the top-level list.
  let next = null;
  for (const e of [].concat(d.onResponseReceivedEndpoints || [])) {
    const list = (e.reloadContinuationItemsCommand || e.appendContinuationItemsAction)?.continuationItems || [];
    const last = list.at(-1)?.continuationItemRenderer;
    if (last) next = find(last, 'continuationCommand')?.token || null;
  }
  return { items: out, next };
}

// ---------- Channel ----------
async function resolveChannelId(id) {
  if (/^UC[\w-]{22}$/.test(id)) return id;
  const path = id.startsWith('@') ? id : id.startsWith('/') ? id.slice(1) : `channel/${id}`;
  const d = await call('navigation/resolve_url', { url: `https://www.youtube.com/${path}` });
  const found = d.endpoint?.browseEndpoint?.browseId;
  if (!found) throw new ApiError('Channel not found.', 404);
  return found;
}

function parseRss(xml, channelId) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const ns = (el, name) => el.getElementsByTagNameNS('*', name)[0];
  return Array.from(doc.getElementsByTagName('entry')).map((e) => {
    const id = ns(e, 'videoId')?.textContent;
    const link = e.querySelector('link')?.getAttribute('href') || '';
    return {
      type: 'video',
      id,
      title: e.querySelector('title')?.textContent || '',
      channelTitle: e.querySelector('author > name')?.textContent || '',
      channelId: ns(e, 'channelId')?.textContent || channelId,
      thumb: vthumb(id),
      published: e.querySelector('published')?.textContent || null,
      views: Number(ns(e, 'statistics')?.getAttribute('views')) || null,
      short: link.includes('/shorts/'),
    };
  });
}

export const innertube = {
  name: 'YouTube (relay)',
  canStream: false,

  async trending(kind = 'trending', next) {
    if (kind === 'trending') {
      // No Trending page any more: mix the top videos of YouTube's topic channels.
      if (next) return { items: [], next: null };
      const lists = await Promise.all(['music', 'gaming', 'news', 'sports'].map((k) => innertube.trending(k).then((r) => r.items.filter((v) => v.type === 'video' && !v.short && !v.isLive), () => [])));
      const out = [];
      const seen = new Set();
      for (let i = 0; i < 40; i++) for (const l of lists) if (l[i] && !seen.has(l[i].id)) (seen.add(l[i].id), out.push(l[i]));
      if (!out.length) throw new ApiError('Could not load Trending.', 'empty');
      return { items: out, next: null };
    }
    if (DEST[kind]) {
      if (next) return page('browse', null, next);
      return cached(`it:dest:${getSettings().region}:${kind}`, 1800, () => page('browse', { browseId: DEST[kind] }));
    }
    return innertube.search(SEARCH_FOR[kind] || kind, { type: 'video', date: 'month', sort: 'viewCount' }, next);
  },

  async live(next) {
    const res = await innertube.trending('live', next);
    res.items = [...res.items.filter((v) => v.isLive), ...res.items.filter((v) => !v.isLive)];
    return res;
  },

  /** Shorts: a page of popular shorts, then YouTube's endless Shorts sequence. `seed` continues from one short. */
  async shorts(next, seed) {
    if (!next && !seed) {
      const res = await innertube.search('#shorts', { type: 'shorts' });
      const items = res.items.filter((v) => v.short || v.type === 'video');
      return { items, next: items[0] ? 'seed:' + items.at(-1).id : null };
    }
    const params = next?.startsWith('seq:') ? next.slice(4) : seedSequence(next?.startsWith('seed:') ? next.slice(5) : seed);
    const d = await call('reel/reel_watch_sequence', { sequenceParams: params });
    const items = (d.entries || [])
      .filter((e) => !isAdEntry(e))
      .map((e) => e.command?.reelWatchEndpoint?.videoId)
      .filter(Boolean)
      .map((id) => ({ type: 'video', id, title: '', channelTitle: '', channelId: '', thumb: vthumb(id), short: true }));
    const token = d.continuationEndpoint?.continuationCommand?.token;
    return { items, next: token ? 'seq:' + token : null };
  },

  async search(q, opts = {}, next) {
    if (opts.channelId) return innertube.channelTab({ id: opts.channelId, query: q }, 'search', next);
    const type = opts.live || opts.duration ? 'video' : opts.type && opts.type !== 'all' ? opts.type : undefined;
    const key = `it:search:${getSettings().lang}:${q}:${JSON.stringify(opts)}:${next || ''}`;
    return cached(key, 1800, () => page('search', { query: q, params: searchParams({ ...opts, type }) }, next));
  },

  async video(id) {
    const v = await watchPage(id);
    return { ...v };
  },

  async related(video, next) {
    if (next) return page('next', null, next);
    const v = await watchPage(video.id);
    return { items: v.related, next: v.relatedNext };
  },

  async channel(id) {
    const cid = await resolveChannelId(id);
    return cached(`it:channel:${cid}`, 3600, async () => {
      const d = await call('browse', { browseId: cid });
      const meta = d.metadata?.channelMetadataRenderer || {};
      const head = find(d.header, 'pageHeaderViewModel') || {};
      const rows = (find(head, 'contentMetadataViewModel')?.metadataRows || []).flatMap((r) => (r.metadataParts || []).map((p) => txt(p.text)));
      const banner = find(find(head, 'imageBannerViewModel'), 'sources');
      return {
        type: 'channel',
        id: meta.externalId || cid,
        title: meta.title || txt(find(head, 'dynamicTextViewModel')?.text),
        thumb: lastThumb(meta.avatar) || abs(find(find(head, 'avatarViewModel'), 'sources')?.at(-1)?.url),
        subs: parseCount(rows.find((r) => /subscriber/i.test(r))),
        videoCount: parseCount(rows.find((r) => /video/i.test(r))),
        handle: rows.find((r) => r.startsWith('@')) || '',
        description: meta.description || '',
        banner: abs(banner?.at(-1)?.url),
        uploads: 'UU' + cid.slice(2),
      };
    });
  },

  async channelTab(channel, tab = 'videos', next) {
    const id = await resolveChannelId(channel.id);
    const ctx = { channelId: id, channelTitle: channel.title || '' };
    if (next) return page('browse', null, next, ctx);
    if (tab === 'search') return page('browse', { browseId: id, params: TAB_PARAMS.search, query: channel.query || '' }, null, ctx);
    if (tab === 'popular') {
      // The Videos tab's "Popular" chip.
      const d = await call('browse', { browseId: id, params: TAB_PARAMS.videos });
      const chip = [...findAll(d, 'chipViewModel'), ...findAll(d, 'chipCloudChipRenderer')].find((c) => /popular/i.test(txt(c.text)));
      const token = find(chip, 'continuationCommand')?.token;
      return token ? page('browse', null, token, ctx) : collect(listRoot(d), ctx);
    }
    const d = await call('browse', { browseId: id, params: TAB_PARAMS[tab] || TAB_PARAMS.videos });
    // A channel without this tab answers with its Home tab: show nothing rather than the wrong list.
    const selected = findAll(d, 'tabRenderer').find((t) => t.selected);
    if (selected && /^home$/i.test(selected.title || '') && tab !== 'videos') return { items: [], next: null };
    const res = collect(listRoot(d), ctx);
    if (tab === 'shorts') res.items.forEach((v) => Object.assign(v, { short: true, channelId: v.channelId || id, channelTitle: v.channelTitle || ctx.channelTitle }));
    if (tab === 'playlists') res.items = res.items.filter((i) => i.type === 'playlist');
    return res;
  },

  async playlist(id) {
    return cached(`it:playlist:${id}`, 1800, async () => {
      const d = await call('browse', { browseId: 'VL' + id });
      const head = find(d.header, 'pageHeaderViewModel');
      const rows = (find(head, 'contentMetadataViewModel')?.metadataRows || []).flatMap((r) => (r.metadataParts || []).map((p) => txt(p.text) || txt(p.avatarStack?.avatarStackViewModel?.text)));
      const meta = d.metadata?.playlistMetadataRenderer || {};
      const first = collect(listRoot(d)).items.find((v) => v.type === 'video');
      if (!meta.title && !head) throw new ApiError('Playlist not found. It may be private.', 404);
      return {
        type: 'playlist',
        id,
        title: meta.title || txt(find(head, 'dynamicTextViewModel')?.text),
        channelTitle: (rows.find((r) => /^by\s/i.test(r)) || rows[0] || '').replace(/^by\s+/i, ''),
        thumb: first?.thumb || '',
        count: parseCount(rows.find((r) => /video/i.test(r))),
        description: meta.description || '',
      };
    });
  },

  async playlistItems(id, next) {
    const res = await page('browse', { browseId: 'VL' + id }, next);
    res.items = res.items.filter((v) => v.type === 'video');
    return res;
  },

  async comments(videoId, sort = 'relevance', next) {
    if (!next) {
      const v = await watchPage(videoId);
      if (!v.commentsToken) return { items: [], next: null };
      let d = await call('next', { continuation: v.commentsToken });
      if (sort === 'new') {
        const items = find(d, 'sortFilterSubMenuRenderer')?.subMenuItems || [];
        const token = find(items[1], 'continuationCommand')?.token;
        if (token) d = await call('next', { continuation: token });
      }
      return mapComments(d);
    }
    return mapComments(await call('next', { continuation: next }));
  },

  async liveChat() {
    throw new ApiError('Live chat needs the YouTube Data API source.', 'unsupported');
  },

  /** Newest uploads for many channels, from their RSS feeds (exact dates, small and fast). */
  async feed(channelIds, perChannel = 8) {
    const base = relayBase();
    const lists = await pool(channelIds, 6, (id) =>
      cached(`it:rss:${id}`, 900, async () => {
        try {
          const res = await fetch(`${base}/feeds/videos.xml?channel_id=${encodeURIComponent(id)}`);
          if (!res.ok) throw new Error(res.status);
          return parseRss(await res.text(), id).slice(0, perChannel);
        } catch {
          return (await innertube.channelTab({ id }, 'videos').catch(() => ({ items: [] }))).items.slice(0, perChannel);
        }
      }),
    );
    return lists
      .flat()
      .filter(Boolean)
      .sort((a, b) => Date.parse(b.published || 0) - Date.parse(a.published || 0));
  },

  /** For Settings › Test connection. */
  async ping() {
    const res = await fetch(relayBase() + '/').catch(() => null);
    const data = await res?.json().catch(() => null);
    if (!data?.ok) throw new ApiError(`No relay answered at ${relayBase() || '(not set)'}. Check the address.`, 'network');
    return true;
  },
};
