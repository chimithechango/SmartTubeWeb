# SmartTube Web relay

A small Cloudflare Worker that lets SmartTube Web read YouTube **without an API key**.

Browsers stop a web page from calling YouTube's internal API (the one youtube.com and the
SmartTube Android app use), because YouTube doesn't allow requests from other sites. This Worker
passes the app's requests to YouTube and adds the headers that let the browser read the answers.
It stores nothing and only forwards the few read-only calls the app needs: browse, search,
video pages and comments, Shorts, channel lookups and channel RSS feeds.

Cloudflare's free plan allows 100,000 requests a day, far more than one person uses.

## Deploy from the dashboard (about 5 minutes, no tools needed)

1. Sign in at <https://dash.cloudflare.com/> (a free account is enough).
2. Open **Compute › Workers & Pages › Create › Start with Hello World**, give it a name
   such as `smarttube-relay`, then **Deploy**.
3. Click **Edit code**, delete everything in `worker.js`, and paste the contents of
   [`worker.js`](worker.js). In the app, **Settings › Video source › Copy the relay code** copies it for you.
4. Click **Deploy**.
5. Copy the Worker's address (`https://smarttube-relay.<you>.workers.dev`) into
   **Settings › Video source › Relay address**, then press **Test connection**.

## Deploy from the command line

```bash
cd worker
npx wrangler deploy
```

## Only allow your own site (recommended)

Anyone who knows the address could use your relay. To allow only your copy of the app, set the
`ALLOWED_ORIGINS` variable (Worker › **Settings › Variables and Secrets**, type *Text*), for example:

```
https://<you>.github.io,http://localhost:8080
```

or edit it in `wrangler.toml` before deploying.

## Limits

- Playback uses YouTube's embedded player. The built-in player needs an Invidious source, because
  YouTube's video streams only play from the IP address that requested them.
- Live chat isn't available through the relay; it needs the YouTube Data API source.
- YouTube changes its page data from time to time. If lists come back empty, update the app.
