// YouTube IFrame player, driven entirely by our own controls (YouTube's are hidden).

import { BasePlayer, QUALITY_LABEL, HEIGHT_TO_YT } from './base.js';

let apiReady = null;
/** Load YouTube's player script ahead of time, so the first video doesn't wait for it. */
export function preloadPlayerApi() {
  return loadApi().catch(() => {});
}
function loadApi() {
  if (window.YT?.Player) return Promise.resolve();
  if (apiReady) return apiReady;
  apiReady = new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => {
      apiReady = null;
      reject(new Error('Could not load the YouTube player. Check your connection or content blockers.'));
    };
    document.head.appendChild(s);
  });
  return apiReady;
}

const ERRORS = {
  2: 'This video ID is not valid.',
  5: 'The browser could not play this video.',
  100: 'This video is unavailable. It may be private or removed.',
  101: 'The owner does not allow this video to be played outside YouTube.',
  150: 'The owner does not allow this video to be played outside YouTube.',
  153: 'YouTube refused to play this video in an embedded player.',
};

export class EmbedPlayer extends BasePlayer {
  constructor(host, { nocookie = true, captions = false, captionsLang = 'en', lang = 'en', quality = 'auto' } = {}) {
    super();
    this.host = host;
    this.opts = { nocookie, captions, captionsLang, lang, quality };
    this.yt = null;
    this.ready = false;
    this._paused = true;
    this._ended = false;
    this.captionsOn = captions;
    this.captionLang = null;
    this.kind = 'embed';
    this.supportsPip = false;
  }

  async load(videoId, start = 0) {
    await loadApi();
    this.videoId = videoId;
    this._fellBack = false;
    return this._create(videoId, start);
  }

  /** Play another video in the same player: much faster than building a new one. */
  switchTo(videoId, start = 0) {
    if (!this.ready || !this.yt?.loadVideoById) return this.load(videoId, start);
    this.videoId = videoId;
    this._fellBack = false;
    this._ended = false;
    this.yt.loadVideoById({ videoId, startSeconds: Math.floor(start) || 0 });
    return Promise.resolve();
  }

  _create(videoId, start) {
    this.ready = false;
    try {
      this.yt?.destroy?.();
    } catch {}
    const div = document.createElement('div');
    this.host.replaceChildren(div);
    return new Promise((resolve) => {
      this.yt = new YT.Player(div, {
        videoId,
        host: this.opts.nocookie ? 'https://www.youtube-nocookie.com' : 'https://www.youtube.com',
        width: '100%',
        height: '100%',
        playerVars: {
          autoplay: 1,
          controls: 0,
          disablekb: 1,
          fs: 0,
          iv_load_policy: 3,
          modestbranding: 1,
          rel: 0,
          playsinline: 1,
          start: Math.floor(start) || undefined,
          cc_load_policy: this.opts.captions ? 1 : 0,
          cc_lang_pref: this.opts.captionsLang,
          hl: this.opts.lang,
          origin: location.origin,
          enablejsapi: 1,
        },
        events: {
          onReady: () => {
            this.ready = true;
            const iframe = this.yt.getIframe();
            iframe.setAttribute('tabindex', '-1');
            iframe.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture; fullscreen');
            iframe.title = 'Video player';
            if (this.opts.quality !== 'auto') this.setQuality(HEIGHT_TO_YT[this.opts.quality] || this.opts.quality);
            this.yt.playVideo();
            this.emit('ready');
            resolve();
          },
          onStateChange: (e) => {
            const s = e.data;
            if (s === 1) {
              this._paused = false;
              this._ended = false;
              this.emit('play');
            } else if (s === 2) {
              this._paused = true;
              this.emit('pause');
            } else if (s === 0) {
              this._paused = true;
              this._ended = true;
              this.emit('ended');
            } else if (s === 3) this.emit('buffering');
          },
          onError: (e) => {
            const embedBlocked = [101, 150, 153].includes(e.data);
            // Some videos refuse the privacy-enhanced host but play on youtube.com: retry there once.
            if (embedBlocked && this.opts.nocookie && !this._fellBack) {
              this._fellBack = true;
              this.opts.nocookie = false;
              this._create(this.videoId, this.time || 0);
              return;
            }
            this.emit('error', { code: e.data, message: ERRORS[e.data] || `Playback error (${e.data}).`, embedBlocked });
          },
          onApiChange: () => this.emit('tracks'),
          onPlaybackQualityChange: () => this.emit('quality'),
          onPlaybackRateChange: () => this.emit('rate'),
        },
      });
    });
  }

  play() {
    this.yt?.playVideo?.();
  }
  pause() {
    this.yt?.pauseVideo?.();
  }
  seek(t) {
    this.yt?.seekTo?.(Math.max(0, t), true);
    this._ended = false;
  }
  get time() {
    return this.yt?.getCurrentTime?.() || 0;
  }
  get duration() {
    return this.yt?.getDuration?.() || 0;
  }
  get paused() {
    return this._paused;
  }
  get ended() {
    return this._ended;
  }
  get buffered() {
    return this.yt?.getVideoLoadedFraction?.() || 0;
  }
  get rate() {
    return this.yt?.getPlaybackRate?.() || 1;
  }
  setRate(r) {
    this.yt?.setPlaybackRate?.(r);
  }
  rates() {
    return this.yt?.getAvailablePlaybackRates?.() || [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  }
  qualities() {
    const list = this.yt?.getAvailableQualityLevels?.() || [];
    return list.map((q) => ({ id: q, label: QUALITY_LABEL[q] || q }));
  }
  get quality() {
    return this.yt?.getPlaybackQuality?.() || 'auto';
  }
  get qualityLabel() {
    return QUALITY_LABEL[this.quality] || '';
  }
  setQuality(id) {
    // Deprecated upstream: YouTube may ignore this, but it still works for some videos.
    this.yt?.setPlaybackQuality?.(id);
    try {
      this.yt?.setPlaybackQualityRange?.(id, id);
    } catch {}
  }
  captionTracks() {
    try {
      const list = this.yt?.getOption?.('captions', 'tracklist') || [];
      return list.map((t) => ({ lang: t.languageCode, label: t.displayName || t.languageName || t.languageCode, kind: t.kind }));
    } catch {
      return [];
    }
  }
  setCaption(lang) {
    if (!this.yt) return;
    if (!lang) {
      this.yt.unloadModule?.('captions');
      this.captionsOn = false;
      this.captionLang = null;
      return;
    }
    this.yt.loadModule?.('captions');
    try {
      this.yt.setOption('captions', 'track', { languageCode: lang });
    } catch {}
    this.captionsOn = true;
    this.captionLang = lang;
  }
  get volume() {
    return this.yt?.getVolume?.() ?? 100;
  }
  setVolume(v) {
    this.yt?.setVolume?.(v);
    if (v > 0) this.yt?.unMute?.();
  }
  get muted() {
    return !!this.yt?.isMuted?.();
  }
  setMuted(m) {
    m ? this.yt?.mute?.() : this.yt?.unMute?.();
  }
  stats() {
    return { Engine: 'YouTube embedded player', Quality: this.qualityLabel, Speed: this.rate + '×', Buffered: Math.round(this.buffered * 100) + '%' };
  }
  destroy() {
    try {
      this.yt?.destroy?.();
    } catch {}
    this.host.replaceChildren();
    this.handlers = {};
  }
}
