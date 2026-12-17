// Offline app shell. Same-origin files: network first, falling back to cache.
// Third-party requests (YouTube, SponsorBlock...) are never cached here.
const CACHE = 'stw-v5';
const SHELL = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest', 'icons/icon.svg',
  'js/main.js', 'js/util.js', 'js/store.js', 'js/nav.js', 'js/router.js', 'js/ui.js', 'js/icons.js', 'js/theme.js',
  'js/api/index.js', 'js/api/innertube.js', 'js/api/youtube.js', 'js/api/invidious.js', 'js/api/extras.js', 'js/api/cache.js',
  'js/player/base.js', 'js/player/embed.js', 'js/player/native.js',
  'js/views/home.js', 'js/views/browse.js', 'js/views/subscriptions.js', 'js/views/search.js', 'js/views/channel.js',
  'js/views/playlist.js', 'js/views/library.js', 'js/views/settings.js', 'js/views/watch.js', 'js/views/shorts.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))),
  );
});
