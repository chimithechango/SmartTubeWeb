// YouTube Data API v3 backend. Needs an API key; all endpoints used here send CORS headers.

import { getSettings } from '../store.js';
import { parseISODuration, chunk, pool } from '../util.js';
import { cached } from './cache.js';

const BASE = 'https://www.googleapis.com/youtube/v3/';

export class ApiError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

async function call(path, params = {}, { ttl = 600, token } = {}) {
  const s = getSettings();
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, v);
  if (!token) q.set('key', s.apiKey);
  const url = BASE + path + '?' + q;
  return cached(token ? null : url, ttl, async () => {
    const res = await fetch(url, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const reason = data?.error?.errors?.[0]?.reason || '';
      let msg = data?.error?.message || `Request failed (${res.status})`;
      if (reason === 'quotaExceeded') msg = 'The daily YouTube API quota for this key is used up. It resets at midnight Pacific time; you can also add another key in Settings.';
      else if (reason === 'keyInvalid' || /API key not valid/i.test(msg)) msg = 'The YouTube API key in Settings is not valid. Check it and try again.';
      else if (res.status === 403 && /has not been used|disabled/i.test(msg)) msg = 'YouTube Data API v3 is not enabled for this key’s Google Cloud project. Enable it in the Cloud Console.';
      throw new ApiError(msg, reason || res.status);
    }
    return data;
  });
}

function bestThumb(t = {}) {
  return (t.maxres || t.standard || t.high || t.medium || t.default || {}).url || '';
}

function cardThumb(t = {}) {
  return (t.medium || t.high || t.default || {}).url || '';
}

export function mapVideo(v) {
  const sn = v.snippet || {};
  const st = v.statistics || {};
  const live = sn.liveBroadcastContent;
  const id = typeof v.id === 'string' ? v.id : v.id?.videoId || sn.resourceId?.videoId || v.contentDetails?.videoId;
  return {
    type: 'video',
    id,
    title: sn.title || '',
    channelTitle: sn.videoOwnerChannelTitle || sn.channelTitle || '',
    channelId: sn.videoOwnerChannelId || sn.channelId || '',
    thumb: cardThumb(sn.thumbnails) || `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    poster: bestThumb(sn.thumbnails),
    duration: parseISODuration(v.contentDetails?.duration),
    views: v.liveStreamingDetails?.concurrentViewers ?? st.viewCount ?? null,
    likes: st.likeCount ?? null,
    comments: st.commentCount ?? null,
    published: v.contentDetails?.videoPublishedAt || sn.publishedAt || null,
    isLive: live === 'live',
    isUpcoming: live === 'upcoming',
    description: sn.description || '',
    tags: sn.tags || [],
    categoryId: sn.categoryId,
    liveChatId: v.liveStreamingDetails?.activeLiveChatId || null,
    scheduled: v.liveStreamingDetails?.scheduledStartTime || null,
    captionsAvailable: v.contentDetails?.caption === 'true',
    definition: v.contentDetails?.definition,
    embeddable: v.status?.embeddable !== false,
  };
}

function mapChannel(c) {
  const sn = c.snippet || {};
  const id = typeof c.id === 'string' ? c.id : c.id?.channelId || sn.channelId;
  return {
    type: 'channel',
    id,
    title: sn.title || sn.channelTitle || '',
    thumb: cardThumb(sn.thumbnails),
    subs: c.statistics?.hiddenSubscriberCount ? null : c.statistics?.subscriberCount ?? null,
    videoCount: c.statistics?.videoCount ?? null,
    description: sn.description || '',
    handle: sn.customUrl || '',
    banner: c.brandingSettings?.image?.bannerExternalUrl ? c.brandingSettings.image.bannerExternalUrl + '=w1920-fcrop64=1,00005a57ffffa5a8-k-c0xffffffff-no-nd-rj' : '',
    uploads: c.contentDetails?.relatedPlaylists?.uploads || (id ? 'UU' + id.slice(2) : ''),
  };
}

function mapPlaylist(p) {
  const sn = p.snippet || {};
  return {
    type: 'playlist',
    id: typeof p.id === 'string' ? p.id : p.id?.playlistId,
    title: sn.title || '',
    channelTitle: sn.channelTitle || '',
    channelId: sn.channelId || '',
    thumb: cardThumb(sn.thumbnails),
    count: p.contentDetails?.itemCount ?? null,
    description: sn.description || '',
  };
}

/** Fill in duration/views for search & playlist results (1 quota unit per 50 videos). */
async function hydrateVideos(ids) {
  ids = ids.filter(Boolean);
  if (!ids.length) return [];
  const parts = await Promise.all(
    chunk(ids, 50).map((c) => call('videos', { part: 'snippet,contentDetails,statistics,liveStreamingDetails', id: c.join(','), maxResults: 50, hl: getSettings().lang }, { ttl: 1800 })),
  );
  const byId = new Map();
  for (const p of parts) for (const v of p.items || []) byId.set(v.id, mapVideo(v));
  return ids.map((id) => byId.get(id)).filter(Boolean);
}

async function hydrateChannels(items) {
  const ids = items.filter((i) => i.type === 'channel').map((i) => i.id);
  if (!ids.length) return items;
  const data = await call('channels', { part: 'snippet,statistics', id: ids.join(','), maxResults: 50 }, { ttl: 3600 });
  const byId = new Map((data.items || []).map((c) => [c.id, mapChannel(c)]));
  return items.map((i) => (i.type === 'channel' && byId.has(i.id) ? byId.get(i.id) : i));
}

const CATEGORY = { trending: '', music: '10', gaming: '20', news: '25', sports: '17', film: '1', tech: '28', comedy: '23', entertainment: '24' };

export const youtube = {
  name: 'YouTube Data API',
  canStream: false,

  async trending(kind = 'trending', next) {
    const s = getSettings();
    const cat = CATEGORY[kind] ?? '';
    try {
      const data = await call('videos', {
        part: 'snippet,contentDetails,statistics,liveStreamingDetails',
        chart: 'mostPopular',
        regionCode: s.region,
        videoCategoryId: cat || undefined,
        maxResults: 30,
        pageToken: next,
        hl: s.lang,
      });
      return { items: (data.items || []).map(mapVideo), next: data.nextPageToken || null };
    } catch (e) {
      // Some categories have no chart in some regions: fall back to a search.
      if (cat && (e.code === 400 || e.code === 404 || e.code === 'invalidCategoryId' || e.code === 'notFound')) {
        return youtube.search(kind, { type: 'video', sort: 'date' }, next);
      }
      throw e;
    }
  },

  async live(next) {
    return youtube.search('', { type: 'video', live: true, sort: 'viewCount' }, next);
  },

  async shorts(next) {
    return youtube.search('#shorts', { type: 'video', duration: 'short', sort: 'viewCount', date: 'week' }, next);
  },

  async search(q, opts = {}, next) {
    const s = getSettings();
    const after = { hour: 3600e3, today: 86400e3, week: 604800e3, month: 2592000e3, year: 31536000e3 }[opts.date];
    const data = await call(
      'search',
      {
        part: 'snippet',
        q,
        type: opts.duration || opts.live || opts.channelId ? 'video' : opts.type && opts.type !== 'all' ? opts.type : 'video,channel,playlist',
        order: opts.sort || 'relevance',
        videoDuration: opts.duration && opts.duration !== 'any' ? opts.duration : undefined,
        eventType: opts.live ? 'live' : undefined,
        publishedAfter: after ? new Date(Date.now() - after).toISOString() : undefined,
        channelId: opts.channelId,
        regionCode: s.region,
        relevanceLanguage: s.lang,
        maxResults: 25,
        pageToken: next,
        safeSearch: 'none',
      },
      { ttl: 1800 },
    );
    const raw = data.items || [];
    const videoIds = raw.filter((r) => r.id.kind === 'youtube#video').map((r) => r.id.videoId);
    const videos = new Map((await hydrateVideos(videoIds)).map((v) => [v.id, v]));
    let items = raw
      .map((r) => {
        if (r.id.kind === 'youtube#video') return videos.get(r.id.videoId) || mapVideo(r);
        if (r.id.kind === 'youtube#channel') return mapChannel(r);
        if (r.id.kind === 'youtube#playlist') return mapPlaylist(r);
        return null;
      })
      .filter(Boolean);
    items = await hydrateChannels(items).catch(() => items);
    return { items, next: data.nextPageToken || null };
  },

  async video(id) {
    const data = await call('videos', { part: 'snippet,contentDetails,statistics,liveStreamingDetails,status', id, hl: getSettings().lang }, { ttl: 600 });
    if (!data.items?.length) throw new ApiError('This video is unavailable. It may be private or removed.', 404);
    return mapVideo(data.items[0]);
  },

  async related(video, next) {
    // The API no longer has a "related" endpoint; search by title for similar videos.
    const q = (video.title || '').replace(/[|#()[\]]/g, ' ').split(/\s+/).slice(0, 8).join(' ');
    const res = await youtube.search(q, { type: 'video' }, next);
    res.items = res.items.filter((v) => v.id !== video.id);
    return res;
  },

  async channel(id) {
    const params = { part: 'snippet,statistics,brandingSettings,contentDetails' };
    if (id.startsWith('@')) params.forHandle = id;
    else params.id = id;
    const data = await call('channels', params, { ttl: 3600 });
    if (!data.items?.length) throw new ApiError('Channel not found.', 404);
    return mapChannel(data.items[0]);
  },

  async channelTab(channel, tab = 'videos', next) {
    const id = channel.id;
    if (tab === 'playlists') {
      const data = await call('playlists', { part: 'snippet,contentDetails', channelId: id, maxResults: 30, pageToken: next });
      return { items: (data.items || []).map(mapPlaylist), next: data.nextPageToken || null };
    }
    if (tab === 'popular') return youtube.search('', { type: 'video', channelId: id, sort: 'viewCount' }, next);
    if (tab === 'search') return youtube.search(channel.query || '', { type: 'video', channelId: id }, next);
    // Undocumented but long-standing upload playlists: UULF = videos, UUSH = shorts, UULV = live.
    const prefix = { videos: 'UULF', shorts: 'UUSH', live: 'UULV' }[tab] || 'UU';
    try {
      return await youtube.playlistItems(prefix + id.slice(2), next);
    } catch (e) {
      if (tab === 'videos') return youtube.playlistItems('UU' + id.slice(2), next);
      if (e.code === 404 || e.code === 'playlistNotFound') return { items: [], next: null };
      throw e;
    }
  },

  async playlist(id) {
    const data = await call('playlists', { part: 'snippet,contentDetails', id }, { ttl: 1800 });
    if (!data.items?.length) throw new ApiError('Playlist not found. It may be private.', 404);
    return mapPlaylist(data.items[0]);
  },

  async playlistItems(id, next) {
    const data = await call('playlistItems', { part: 'snippet,contentDetails', playlistId: id, maxResults: 50, pageToken: next }, { ttl: 900 });
    const ids = (data.items || []).map((i) => i.contentDetails?.videoId).filter(Boolean);
    const items = await hydrateVideos(ids);
    return { items, next: data.nextPageToken || null, total: data.pageInfo?.totalResults };
  },

  async comments(videoId, sort = 'relevance', next) {
    const data = await call('commentThreads', { part: 'snippet,replies', videoId, order: sort === 'new' ? 'time' : 'relevance', maxResults: 25, pageToken: next, textFormat: 'plainText' }, { ttl: 300 });
    const map = (c) => ({
      author: c.snippet.authorDisplayName,
      authorThumb: c.snippet.authorProfileImageUrl,
      authorChannelId: c.snippet.authorChannelId?.value,
      text: c.snippet.textDisplay,
      likes: c.snippet.likeCount,
      published: c.snippet.publishedAt,
    });
    return {
      items: (data.items || []).map((t) => ({
        ...map(t.snippet.topLevelComment),
        replyCount: t.snippet.totalReplyCount,
        replies: (t.replies?.comments || []).map(map),
      })),
      next: data.nextPageToken || null,
    };
  },

  async liveChat(chatId, next) {
    const data = await call('liveChat/messages', { liveChatId: chatId, part: 'snippet,authorDetails', pageToken: next, maxResults: 200 }, { ttl: 0 });
    return {
      items: (data.items || []).map((m) => ({ id: m.id, author: m.authorDetails?.displayName, text: m.snippet?.displayMessage || '', owner: m.authorDetails?.isChatOwner, mod: m.authorDetails?.isChatModerator })),
      next: data.nextPageToken,
      interval: data.pollingIntervalMillis || 5000,
    };
  },

  /** Latest uploads for many channels (about 2 quota units per channel). */
  async feed(channelIds, perChannel = 8) {
    const lists = await pool(channelIds, 6, async (id) => {
      const data = await call('playlistItems', { part: 'contentDetails', playlistId: 'UU' + id.slice(2), maxResults: perChannel }, { ttl: 900 });
      return (data.items || []).map((i) => i.contentDetails.videoId);
    });
    const ids = [...new Set(lists.flat().filter(Boolean))];
    const videos = await hydrateVideos(ids);
    return videos.sort((a, b) => Date.parse(b.published || 0) - Date.parse(a.published || 0));
  },

  // ---- Google account import (OAuth access token) ----
  async mySubscriptions(token) {
    const out = [];
    let next;
    do {
      const data = await call('subscriptions', { part: 'snippet', mine: true, maxResults: 50, pageToken: next, order: 'alphabetical' }, { token });
      for (const s of data.items || []) out.push({ id: s.snippet.resourceId.channelId, title: s.snippet.title, thumb: cardThumb(s.snippet.thumbnails) });
      next = data.nextPageToken;
    } while (next && out.length < 5000);
    return out;
  },

  async myPlaylists(token) {
    const data = await call('playlists', { part: 'snippet,contentDetails', mine: true, maxResults: 50 }, { token });
    return (data.items || []).map(mapPlaylist);
  },

  async myLiked(token) {
    const out = [];
    let next;
    do {
      const data = await call('videos', { part: 'snippet,contentDetails,statistics', myRating: 'like', maxResults: 50, pageToken: next }, { token });
      out.push(...(data.items || []).map(mapVideo));
      next = data.nextPageToken;
    } while (next && out.length < 1000);
    return out;
  },
};
