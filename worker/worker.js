// SmartTube Web relay — a Cloudflare Worker that lets the web app read YouTube without an API key.
//
// Browsers block a page on another site from calling YouTube's internal API ("InnerTube", the one
// YouTube's own website and apps use). This Worker forwards those calls and adds the headers that
// let the app read the answers. It keeps nothing and only passes on the few read-only requests the
// app needs: browsing, search, video pages, comments, Shorts and channel RSS feeds.
//
// Deploy: see worker/README.md. Optional setting (Worker › Settings › Variables):
//   ALLOWED_ORIGINS  Comma-separated sites allowed to use this relay, e.g.
//                    "https://you.github.io,http://localhost:8080". Default "*" (any site).

const YT = 'https://www.youtube.com';

// InnerTube endpoints the app uses. Everything else is refused.
const ENDPOINTS = new Set(['browse', 'search', 'next', 'navigation/resolve_url', 'reel/reel_watch_sequence']);

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAX_BODY = 64 * 1024;

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowList = String(env?.ALLOWED_ORIGINS || '*')
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean);
    const any = allowList.includes('*');
    const allowed = any || allowList.includes(origin);
    const cors = {
      'Access-Control-Allow-Origin': any ? '*' : allowed ? origin : 'null',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    };

    if (request.method === 'OPTIONS') return new Response(null, { status: allowed ? 204 : 403, headers: cors });
    const url = new URL(request.url);

    // Health check, used by the app's "Test connection".
    if (request.method === 'GET' && url.pathname === '/') return json({ ok: true, name: 'smarttube-web-relay', version: 1 }, 200, cors);
    if (!allowed) return json({ error: { message: 'This site is not allowed to use this relay (ALLOWED_ORIGINS).' } }, 403, cors);

    // Channel upload feeds (RSS), used for the Subscriptions feed.
    if (request.method === 'GET' && url.pathname === '/feeds/videos.xml') {
      const id = url.searchParams.get('channel_id') || '';
      if (!/^UC[\w-]{22}$/.test(id)) return json({ error: { message: 'Bad channel_id' } }, 400, cors);
      const res = await fetch(`${YT}/feeds/videos.xml?channel_id=${id}`, { headers: { 'User-Agent': UA }, cf: { cacheTtl: 600, cacheEverything: true } });
      return new Response(res.body, { status: res.status, headers: { ...cors, 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=600' } });
    }

    const m = url.pathname.match(/^\/youtubei\/v1\/(.+)$/);
    if (request.method !== 'POST' || !m || !ENDPOINTS.has(m[1])) return json({ error: { message: 'Not found' } }, 404, cors);

    const body = await request.text();
    if (body.length > MAX_BODY) return json({ error: { message: 'Request too large' } }, 413, cors);
    let client;
    try {
      client = JSON.parse(body)?.context?.client;
    } catch {}
    if (!client?.clientName || !client?.clientVersion) return json({ error: { message: 'Expected an InnerTube request with context.client' } }, 400, cors);

    const res = await fetch(`${YT}/youtubei/v1/${m[1]}?prettyPrint=false`, {
      method: 'POST',
      body,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': UA,
        Origin: YT,
        Referer: YT + '/',
        'Accept-Language': client.hl || 'en',
        'X-YouTube-Client-Name': '1',
        'X-YouTube-Client-Version': client.clientVersion,
      },
    });
    return new Response(res.body, { status: res.status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
  },
};

function json(data, status, headers) {
  return new Response(JSON.stringify(data), { status, headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' } });
}
