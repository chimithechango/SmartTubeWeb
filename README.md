# SmartTube Web

An unofficial browser port of [SmartTube](https://github.com/yuliskov/SmartTube), the open-source Android TV YouTube client. It is a static site with no build step, so it runs on GitHub Pages and works in TV browsers, on desktops and on phones. Not affiliated with YouTube or Google.

## Features

| SmartTube feature | In SmartTube Web |
|---|---|
| TV interface with D-pad navigation | Spatial arrow-key navigation, remote back/media keys (webOS, Tizen, Fire TV), gamepads, long-press OK for item menus |
| Home rows (Subscriptions, Recommended, Trending, Music, Gaming, News, Live, Shorts…) | Same, choose which rows appear |
| Shorts | Vertical full-screen feed like YouTube Shorts: snap-scroll with the wheel, swipes, ↑/↓ / D-pad or on-screen arrows; looping playback, like/dislike counts, comments, share, subscribe |
| Search | Suggestions, search history, voice search, filters (type, sort, date, duration) |
| Channels | Videos, Shorts, Live, Playlists, Popular, in-channel search, About |
| Subscriptions without a Google account | Stored locally; import from Google account, Google Takeout, NewPipe/FreeTube or OPML |
| History, resume, Watch later, playlists | Local, with backup/restore to a file |
| SponsorBlock | Per-category skip/ask/off, seek bar markers, highlight jump, undo, mute segments |
| DeArrow, Return YouTube Dislike | Yes |
| Player: speed, quality, subtitles, chapters, repeat modes, autoplay with "Up next" | Yes (speed up to 4× and every quality with the built-in player) |
| Customizable player buttons | Yes |
| Description, comments, live chat | Yes (live chat with the YouTube Data API source) |
| Sleep timer, screen off, screensaver, clock | Yes |
| Picture-in-picture, background audio | Built-in player |
| Hide Shorts / watched / channels / keywords | Yes |

## Video sources

Browsers cannot call YouTube's private API the way the Android app does, so the app reads YouTube through one of these (Settings › Video source):

- **Your own relay (no API key, recommended)**: a free Cloudflare Worker ([`worker/`](worker/README.md)) that forwards the app's requests to YouTube's internal API, the one youtube.com itself uses. No key, no daily quota, real Shorts feed. Setup takes about 5 minutes in the Cloudflare dashboard; the steps are in [`worker/README.md`](worker/README.md) and in the app. Playback uses YouTube's embedded player.
- **YouTube Data API v3**: paste a free API key from the Google Cloud Console. Playback uses YouTube's embedded player driven by the app's own controls. The free quota is 10,000 units/day; results are cached to stretch it.
- **Invidious**: point it at an instance whose API allows cross-site requests (most public ones no longer do, so self-hosting is the reliable option). This also enables the built-in player: no ads, DASH up to 4K/8K, any speed, PiP.

All settings, keys and data stay in the browser's local storage.

### Known limits of a web port
- With the embedded player, YouTube may show ads and may ignore the chosen quality; videos whose owners block embedding can't be played (the app offers "Open on YouTube" or the built-in player).
- YouTube no longer has a Trending page; with the relay, Trending mixes the top videos of YouTube's Music, Gaming, News and Sports channels.
- No YouTube account actions (likes, comments, subscriptions on YouTube itself). "Like" adds to a local *Liked videos* playlist.
- Casting and the Android-specific features (codec/HDR switching, app updater, AFR) have no browser equivalent.

## Deploying to GitHub Pages

1. Merge this into `main`.
2. In the repository: **Settings › Pages › Build and deployment › Source: GitHub Actions**.
3. The workflow in `.github/workflows/pages.yml` publishes the site on every push to `main` (or run it manually).

If you restrict your API key by HTTP referrer, add `https://<user>.github.io/*`. For Google-account import, add the same origin to your OAuth client's *Authorized JavaScript origins*.

## Running locally

```sh
python3 -m http.server 8080
# open http://localhost:8080
```

## Controls

| Key | Action |
|---|---|
| Arrows / D-pad | Move; seek while playing |
| Enter / OK | Select; play/pause |
| Hold Enter / Menu | Options for the focused item |
| Esc / Back | Back; hide player controls |
| ↑ / ↓ in Shorts | Previous / next short (Space plays/pauses, M mutes) |
| Space, K · J, L | Play/pause · ±10 s |
| Shift+N / Shift+P | Next / previous video |
| < > | Speed |
| C F M I | Subtitles, fullscreen, mute, picture-in-picture |
| 0–9 | Jump to 0–90 % |
| S | Skip the SponsorBlock segment on screen |

## Credits

[SmartTube](https://github.com/yuliskov/SmartTube) by Yuriy Liskov. [SponsorBlock](https://sponsor.ajay.app) and [DeArrow](https://dearrow.ajay.app) by Ajay Ramachandran. [Return YouTube Dislike](https://returnyoutubedislike.com). [Invidious](https://invidious.io). [Shaka Player](https://github.com/shaka-project/shaka-player).
