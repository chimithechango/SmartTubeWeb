// Invidious backend. No API key; needs an instance whose API is enabled and sends CORS headers
// (most self-hosted instances). Also provides direct streams for the built-in player.

import { getSettings } from '../store.js';
import { pool, isoDate } from '../util.js';
import { cached } from './cache.js';
import { ApiError } from './youtube.js';

const TIMEOUT_MS = 8000;

function base() {
  let b = getSettings().invidiousInstance.trim().replace(/\/+$/, '');
  if (b && !/^https?:\/\//.test(b)) b = 'https://' + b;
  return b;
}

async function call(path, params = {}, ttl = 600) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, v);
  const s = getSettings();
  if (!q.has('region')) q.set('region', s.region);
  if (!q.has('hl')) q.set('hl', s.lang);
  const url = `${base()}/api/v1/${path}?${q}`;
  return cached(url, ttl, async () => {
    let res;
    // A server that doesn't answer shouldn't hold the page up: give up after a few seconds.
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      res = await fetch(url, { signal: ctl.signal });
    } catch {
      throw ctl.signal.aborted
        ? new ApiError(`${base()} took too long to answer. It may be overloaded; try another server.`, 'timeout')
        : new ApiError(`Could not reach ${base()}. The instance may be down or may not allow requests from this site (CORS).`, 'network');
    } finally {
      clearTimeout(timer);
    }
    const data = await res.json().catch(() => null);
    if (res.status === 403 || res.status === 401 || res.status === 429)
      throw new ApiError(`${base()} refused the request (${res.status}). Most public Invidious servers have turned off their API for other sites; pick another server, host your own, or use the relay.`, res.status);
    if (!res.ok || !data) throw new ApiError(data?.error || `The Invidious instance answered with an error (${res.status}).`, res.status);
    if (data.error) throw new ApiError(data.error, 'error');
    return data;
  });
}

function abs(u) {
  if (!u) return '';
  if (u.startsWith('//')) return 'https:' + u;
  if (u.startsWith('/')) return base() + u;
  return u;
}

function thumbOf(list, prefer = ['medium', 'high', 'sddefault', 'maxresdefault', 'default']) {
  if (!Array.isArray(list) || !list.length) return '';
  for (const q of prefer) {
    const t = list.find((x) => x.quality === q);
    if (t) return abs(t.url);
  }
  return abs(list[0].url);
}

function authorThumb(list) {
  if (!Array.isArray(list) || !list.length) return '';
  const t = list.find((x) => x.width >= 88) || list.at(-1);
  return abs(t.url);
}

function mapVideo(v) {
  return {
    type: 'video',
    id: v.videoId,
    title: v.title || '',
    channelTitle: v.author || '',
    channelId: v.authorId || '',
    thumb: `https://i.ytimg.com/vi/${v.videoId}/mqdefault.jpg`,
    poster: `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
    duration: v.lengthSeconds || null,
    views: v.viewCount ?? null,
    likes: v.likeCount ?? null,
    published: isoDate(v.published),
    publishedText: v.publishedText,
    isLive: !!v.liveNow,
    isUpcoming: !!v.isUpcoming || !!v.premiereTimestamp,
    description: v.description || '',
    tags: v.keywords || [],
  };
}

function mapChannel(c) {
  return {
    type: 'channel',
    id: c.authorId,
    title: c.author,
    thumb: authorThumb(c.authorThumbnails),
    subs: c.subCount ?? null,
    videoCount: c.videoCount ?? null,
    description: c.description || '',
    handle: c.channelHandle || '',
    banner: c.authorBanners?.[0] ? abs(c.authorBanners[0].url) : '',
  };
}

function mapPlaylist(p) {
  return {
    type: 'playlist',
    id: p.playlistId,
    title: p.title,
    channelTitle: p.author,
    channelId: p.authorId,
    thumb: p.playlistThumbnail ? abs(p.playlistThumbnail) : p.videos?.[0] ? `https://i.ytimg.com/vi/${p.videos[0].videoId}/mqdefault.jpg` : '',
    count: p.videoCount ?? null,
    description: p.description || '',
  };
}

function mapAny(i) {
  if (i.type === 'video' || i.type === 'shortVideo') return mapVideo(i);
  if (i.type === 'channel') return mapChannel(i);
  if (i.type === 'playlist') return mapPlaylist(i);
  return null;
}

const TRENDING = { trending: '', music: 'music', gaming: 'gaming', film: 'movies', news: 'news' };
const SEARCH_FOR = { sports: 'sports', tech: 'technology', comedy: 'comedy', entertainment: 'entertainment' };

export const invidious = {
  name: 'Invidious',
  canStream: true,

  async trending(kind = 'trending', next) {
    if (SEARCH_FOR[kind]) return invidious.search(SEARCH_FOR[kind], { type: 'video', sort: 'date' }, next);
    if (next) return { items: [], next: null };
    try {
      const data = await call('trending', { type: TRENDING[kind] || undefined });
      return { items: data.map(mapVideo), next: null };
    } catch (e) {
      if (kind === 'trending') {
        const data = await call('popular');
        return { items: data.map(mapVideo), next: null };
      }
      return invidious.search(kind, { type: 'video', sort: 'date' }, next);
    }
  },

  live(next) {
    return invidious.search('live', { type: 'video', features: 'live' }, next);
  },

  shorts(next) {
    return invidious.search('#shorts', { type: 'video', duration: 'short', date: 'week' }, next);
  },

  async search(q, opts = {}, next) {
    const page = next || 1;
    const sort = { relevance: 'relevance', date: 'upload_date', viewCount: 'view_count', rating: 'rating' }[opts.sort || 'relevance'];
    const duration = { short: 'short', medium: 'medium', long: 'long' }[opts.duration];
    const date = { hour: 'hour', today: 'today', week: 'week', month: 'month', year: 'year' }[opts.date];
    const data = opts.channelId
      ? await call(`channels/search/${opts.channelId}`, { q, page }, 1800)
      : await call('search', { q, page, type: opts.type && opts.type !== 'all' ? opts.type : 'all', sort, duration, date, features: opts.live ? 'live' : opts.features }, 1800);
    const items = data.map(mapAny).filter(Boolean);
    return { items, next: items.length ? page + 1 : null };
  },

  async video(id) {
    const v = await call(`videos/${id}`, { local: 'true' }, 600);
    const out = mapVideo(v);
    out.channelThumb = authorThumb(v.authorThumbnails);
    out.subsText = v.subCountText;
    out.captions = (v.captions || []).map((c) => ({ lang: c.language_code || c.languageCode, label: c.label, url: abs(c.url) }));
    out.formatStreams = (v.formatStreams || []).map((f) => ({ url: abs(f.url), quality: f.qualityLabel || f.resolution, type: f.type, height: parseInt(f.resolution || f.qualityLabel) || 0 }));
    out.adaptive = (v.adaptiveFormats || []).length > 0;
    out.dash = v.dashUrl ? abs(v.dashUrl) + (v.dashUrl.includes('?') ? '&' : '?') + 'local=true' : `${base()}/api/manifest/dash/id/${id}?local=true`;
    out.hls = v.hlsUrl ? abs(v.hlsUrl) : null;
    out.storyboards = (v.storyboards || []).map((s) => ({ ...s, url: abs(s.templateUrl || s.url) }));
    out.related = (v.recommendedVideos || []).map(mapVideo);
    return out;
  },

  async related(video, next) {
    if (next) return { items: [], next: null };
    const v = video.related ? video : await invidious.video(video.id);
    return { items: v.related || [], next: null };
  },

  async channel(id) {
    if (id.startsWith('@')) {
      const res = await call('search', { q: id, type: 'channel' });
      const hit = res.find((c) => c.type === 'channel');
      if (!hit) throw new ApiError('Channel not found.', 404);
      id = hit.authorId;
    }
    const c = await call(`channels/${id}`, {}, 3600);
    return mapChannel(c);
  },

  async channelTab(channel, tab = 'videos', next) {
    const id = channel.id;
    if (tab === 'search') return invidious.search(channel.query || '', { channelId: id }, next);
    const path = { videos: 'videos', shorts: 'shorts', live: 'streams', playlists: 'playlists', popular: 'videos' }[tab] || 'videos';
    const data = await call(`channels/${id}/${path}`, { continuation: next, sort_by: tab === 'popular' ? 'popular' : undefined }, 900);
    const list = data.videos || data.playlists || [];
    return { items: list.map((i) => (tab === 'playlists' ? mapPlaylist(i) : mapVideo({ ...i, author: i.author || channel.title, authorId: i.authorId || id }))), next: data.continuation || null };
  },

  async playlist(id) {
    const p = await call(`playlists/${id}`, {}, 1800);
    return mapPlaylist(p);
  },

  async playlistItems(id, next) {
    const page = next || 1;
    const p = await call(`playlists/${id}`, { page }, 900);
    const items = (p.videos || []).map(mapVideo);
    return { items, next: items.length >= 100 ? page + 1 : null, total: p.videoCount };
  },

  async comments(videoId, sort = 'relevance', next) {
    const data = await call(`comments/${videoId}`, { sort_by: sort === 'new' ? 'new' : 'top', continuation: next }, 300);
    return {
      items: (data.comments || []).map((c) => ({
        author: c.author,
        authorThumb: authorThumb(c.authorThumbnails),
        authorChannelId: c.authorId,
        text: c.content,
        likes: c.likeCount,
        published: isoDate(c.published),
        replyCount: c.replies?.replyCount || 0,
        replies: [],
      })),
      next: data.continuation || null,
    };
  },

  async liveChat() {
    throw new ApiError('Live chat needs the YouTube Data API source.', 'unsupported');
  },

  async feed(channelIds) {
    const lists = await pool(channelIds, 6, async (id) => {
      const data = await call(`channels/${id}/videos`, {}, 900);
      return (data.videos || []).slice(0, 8).map((v) => mapVideo({ ...v, authorId: v.authorId || id }));
    });
    return lists
      .flat()
      .filter(Boolean)
      .sort((a, b) => Date.parse(b.published || 0) - Date.parse(a.published || 0));
  },

  async suggestions(q) {
    const data = await call('search/suggestions', { q }, 3600);
    return data.suggestions || [];
  },
};

/** Healthy public instances whose API is open to other sites. */
// Servers known to work, beyond the official list (which marks most servers as closed to other sites).
const EXTRA_INSTANCES = [
  'https://invidious.ducks.party',
  'https://invidious.f5.si',
  'https://invidious.darkness.services',
  'https://yewtu.be',
  'https://invidious.protokolla.fi',
  'https://inv.odyssey346.dev',
  'https://invidious.materialio.us',
];

async function probe(url, path, ms = 6000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  const t0 = performance.now();
  try {
    const res = await fetch(`${url}/api/v1/${path}`, { signal: ctl.signal });
    const data = res.ok ? await res.json() : null;
    return data && !data.error ? { ms: Math.round(performance.now() - t0), data } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Search, then look up a video from those results (a popular one may be answered from a cache). */
async function testInstance(url) {
  const search = await probe(url, 'search?q=news&type=video&sort=upload_date&fields=videoId');
  const id = Array.isArray(search?.data) ? search.data.find((v) => v.videoId)?.videoId : null;
  if (!id) return { status: 'down', ms: null };
  const video = await probe(url, `videos/${id}?fields=videoId,formatStreams`);
  return { status: video?.data.formatStreams?.length ? 'ok' : 'search', ms: search.ms };
}

/**
 * Public Invidious servers, each tested from this browser: whether search and videos work here.
 * Servers that work come first, fastest first.
 */
export async function listInstances() {
  const known = new Map();
  try {
    const res = await fetch('https://api.invidious.io/instances.json?sort_by=health');
    for (const [name, i] of await res.json()) if (i.type === 'https' && !/\.(ygg|onion|i2p)$/.test(name)) known.set(i.uri.replace(/\/+$/, ''), { name, region: i.region, flag: i.flag });
  } catch {}
  for (const url of EXTRA_INSTANCES) if (!known.has(url)) known.set(url, { name: new URL(url).host });
  const list = await Promise.all(
    [...known].map(async ([url, info]) => {
      return { ...info, url, ...(await testInstance(url)) };
    }),
  );
  const rank = { ok: 0, search: 1, down: 2 };
  return list.sort((a, b) => rank[a.status] - rank[b.status] || (a.ms ?? 1e9) - (b.ms ?? 1e9));
}
