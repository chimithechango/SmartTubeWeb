// Built-in <video> player for direct streams (Invidious): DASH/HLS through Shaka Player,
// progressive MP4 as a fallback. Full quality and speed control, PiP and background audio.

import { BasePlayer } from './base.js';

const SHAKA = 'https://cdn.jsdelivr.net/npm/shaka-player@4/dist/shaka-player.compiled.js';
let shakaLoading = null;
// After the Invidious server has failed to play two videos in this visit, go straight to
// YouTube's player instead of waiting for it to fail again.
const FAILS = 'stw.nativeFails';
export function nativeUnreliable() {
  try {
    return Number(sessionStorage.getItem(FAILS)) >= 2;
  } catch {
    return false;
  }
}
export function noteNativeFailure() {
  try {
    sessionStorage.setItem(FAILS, String(Number(sessionStorage.getItem(FAILS)) + 1));
  } catch {}
}
export function resetNativeFailures() {
  try {
    sessionStorage.removeItem(FAILS);
  } catch {}
}

/** Load the streaming engine ahead of time, so the first video doesn't wait for it. */
export function preloadShaka() {
  return loadShaka().catch(() => {});
}

function loadShaka() {
  if (window.shaka) return Promise.resolve(window.shaka);
  if (shakaLoading) return shakaLoading;
  shakaLoading = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SHAKA;
    s.onload = () => {
      window.shaka.polyfill.installAll();
      resolve(window.shaka);
    };
    s.onerror = () => {
      shakaLoading = null;
      reject(new Error('Could not load the streaming engine.'));
    };
    document.head.appendChild(s);
  });
  return shakaLoading;
}

export class NativePlayer extends BasePlayer {
  constructor(host, { quality = 'auto', captions = false, captionsLang = 'en' } = {}) {
    super();
    this.host = host;
    this.opts = { quality, captions, captionsLang };
    this.kind = 'native';
    this.video = document.createElement('video');
    this.video.playsInline = true;
    this.video.autoplay = true;
    this.video.crossOrigin = 'anonymous';
    this.video.setAttribute('tabindex', '-1');
    this.host.replaceChildren(this.video);
    this.shaka = null;
    this.progressive = [];
    this.captionLang = null;
    this.captionsOn = false;
    this._quality = 'auto';
    this.supportsPip = !!document.pictureInPictureEnabled;
    const v = this.video;
    v.addEventListener('play', () => this.emit('play'));
    v.addEventListener('playing', () => this.emit('play'));
    v.addEventListener('pause', () => this.emit('pause'));
    v.addEventListener('ended', () => this.emit('ended'));
    v.addEventListener('waiting', () => this.emit('buffering'));
    v.addEventListener('ratechange', () => this.emit('rate'));
    v.addEventListener('error', () => {
      if (this._fallback) {
        const f = this._fallback;
        this._fallback = null;
        f();
        return;
      }
      this.emit('error', { code: v.error?.code, message: 'The stream could not be played. The server may be blocking it; try another instance or the embedded player.' });
    });
  }

  /** details: the video object from the Invidious backend. */
  async load(details, start = 0) {
    this.details = details;
    this.progressive = (details.formatStreams || []).filter((f) => f.url).sort((a, b) => b.height - a.height);
    // progressiveFirst: play the single-file stream when there is one. It starts several times
    // faster than the adaptive stream, at up to 360p (used for Shorts).
    const quick = this.opts.progressiveFirst && !details.isLive && this.progressive.length;
    const manifest = quick ? null : details.isLive ? details.hls : details.adaptive ? details.dash : null;
    let usedShaka = false;
    if (manifest) {
      try {
        const shaka = await loadShaka();
        if (shaka.Player.isBrowserSupported()) {
          this.shaka = new shaka.Player();
          await this.shaka.attach(this.video);
          // Start playing as soon as half a second is buffered, rather than waiting for two seconds.
          this.shaka.configure({
            streaming: { bufferingGoal: 30, rebufferingGoal: 0.5 },
            manifest: { dash: { ignoreMinBufferTime: true } },
            abr: { enabled: this.opts.quality === 'auto' },
          });
          this.shaka.addEventListener('error', (e) => console.warn('shaka', e.detail));
          this.shaka.addEventListener('variantchanged', () => this.emit('quality'));
          this.shaka.addEventListener('adaptation', () => this.emit('quality'));
          await this.shaka.load(manifest, start || null);
          usedShaka = true;
          if (this.opts.quality !== 'auto') this.setQuality(Number(this.opts.quality));
        }
      } catch (e) {
        console.warn('Adaptive stream failed, using progressive', e);
        try {
          await this.shaka?.destroy();
        } catch {}
        this.shaka = null;
      }
    }
    if (!usedShaka) {
      if (!this.progressive.length) throw new Error('No playable stream was found for this video.');
      const pick = this.pickProgressive(this.opts.quality);
      this.setSource(pick, start);
    }
    this.addCaptionTracks(details.captions || []);
    this.video.play().catch(() => this.emit('pause'));
    this.emit('ready');
    this.emit('tracks');
  }

  pickProgressive(q) {
    if (q === 'auto') return this.progressive[0];
    return this.progressive.find((f) => f.height <= Number(q)) || this.progressive.at(-1);
  }

  setSource(f, start) {
    this._quality = f.height || 'auto';
    this.video.src = f.url;
    if (start) this.video.currentTime = start;
    // If a high progressive stream fails, step down once.
    const idx = this.progressive.indexOf(f);
    this._fallback = idx >= 0 && idx < this.progressive.length - 1 ? () => this.setSource(this.progressive[idx + 1], this.video.currentTime || start) : null;
  }

  addCaptionTracks(list) {
    this.video.querySelectorAll('track').forEach((t) => t.remove());
    this.tracks = list;
    for (const c of list) {
      const t = document.createElement('track');
      t.kind = 'subtitles';
      t.label = c.label;
      t.srclang = c.lang;
      t.src = c.url;
      this.video.appendChild(t);
    }
    if (this.opts.captions) {
      const want = list.find((c) => c.lang?.startsWith(this.opts.captionsLang)) || list[0];
      if (want) setTimeout(() => this.setCaption(want.lang), 300);
    }
  }

  play() {
    this.video.play().catch(() => {});
  }
  pause() {
    this.video.pause();
  }
  seek(t) {
    this.video.currentTime = Math.max(0, Math.min(t, (this.duration || t) - 0.25));
  }
  get time() {
    return this.video.currentTime || 0;
  }
  get duration() {
    const d = this.video.duration;
    if (isFinite(d)) return d;
    const r = this.shaka?.seekRange?.();
    return r ? r.end : this.details?.duration || 0;
  }
  get paused() {
    return this.video.paused;
  }
  get ended() {
    return this.video.ended;
  }
  get buffered() {
    const b = this.video.buffered;
    const d = this.duration;
    if (!b.length || !d) return 0;
    const t = this.time;
    for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.5 && b.end(i) >= t) return b.end(i) / d;
    return b.end(b.length - 1) / d;
  }
  get rate() {
    return this.video.playbackRate;
  }
  setRate(r) {
    this.video.playbackRate = r;
  }
  rates() {
    return [0.25, 0.5, 0.75, 1, 1.1, 1.15, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
  }
  qualities() {
    if (this.shaka) {
      const heights = [...new Set(this.shaka.getVariantTracks().map((t) => t.height).filter(Boolean))].sort((a, b) => b - a);
      return [{ id: 'auto', label: 'Auto' }, ...heights.map((h) => ({ id: h, label: label(h, this.shaka.getVariantTracks().find((t) => t.height === h)?.frameRate) }))];
    }
    return this.progressive.map((f) => ({ id: f.height, label: f.quality || `${f.height}p` }));
  }
  get quality() {
    if (this.shaka) return this.shaka.getConfiguration().abr.enabled ? 'auto' : this.shaka.getVariantTracks().find((t) => t.active)?.height;
    return this._quality;
  }
  get qualityLabel() {
    if (this.shaka) {
      const t = this.shaka.getVariantTracks().find((x) => x.active);
      return t ? label(t.height, t.frameRate) : '';
    }
    return this._quality === 'auto' ? '' : `${this._quality}p`;
  }
  setQuality(h) {
    if (this.shaka) {
      if (h === 'auto') {
        this.shaka.configure({ abr: { enabled: true } });
        return;
      }
      this.shaka.configure({ abr: { enabled: false } });
      const tracks = this.shaka.getVariantTracks().filter((t) => t.height && t.height <= h);
      const best = tracks.sort((a, b) => b.height - a.height || (b.frameRate || 0) - (a.frameRate || 0) || b.bandwidth - a.bandwidth)[0];
      if (best) this.shaka.selectVariantTrack(best, true);
      return;
    }
    const f = this.pickProgressive(h);
    if (f) {
      const t = this.time;
      const wasPaused = this.paused;
      this.setSource(f, t);
      if (!wasPaused) this.play();
    }
  }
  captionTracks() {
    return (this.tracks || []).map((t) => ({ lang: t.lang, label: t.label }));
  }
  setCaption(lang) {
    const tt = this.video.textTracks;
    let found = false;
    for (let i = 0; i < tt.length; i++) {
      const on = !!lang && !found && tt[i].language === lang;
      tt[i].mode = on ? 'showing' : 'disabled';
      if (on) found = true;
    }
    this.captionsOn = found;
    this.captionLang = found ? lang : null;
  }
  get volume() {
    return Math.round(this.video.volume * 100);
  }
  setVolume(v) {
    this.video.volume = Math.max(0, Math.min(1, v / 100));
    if (v > 0) this.video.muted = false;
  }
  get muted() {
    return this.video.muted;
  }
  setMuted(m) {
    this.video.muted = m;
  }
  async pip() {
    if (document.pictureInPictureElement) await document.exitPictureInPicture();
    else await this.video.requestPictureInPicture();
  }
  stats() {
    const s = { Engine: this.shaka ? 'Built-in player (adaptive)' : 'Built-in player (progressive)', Quality: this.qualityLabel, Speed: this.rate + '×' };
    if (this.shaka) {
      const st = this.shaka.getStats();
      const t = this.shaka.getVariantTracks().find((x) => x.active);
      Object.assign(s, {
        Resolution: `${st.width}×${st.height}`,
        Codecs: t ? `${t.videoCodec || '?'} / ${t.audioCodec || '?'}` : '',
        Bandwidth: st.estimatedBandwidth ? (st.estimatedBandwidth / 1e6).toFixed(1) + ' Mbps' : '',
        'Dropped frames': st.droppedFrames,
      });
    } else Object.assign(s, { Resolution: `${this.video.videoWidth}×${this.video.videoHeight}` });
    return s;
  }
  destroy() {
    this._fallback = null;
    try {
      this.shaka?.destroy();
    } catch {}
    this.video.removeAttribute('src');
    this.video.load();
    this.host.replaceChildren();
    this.handlers = {};
  }
}

function label(h, fps) {
  const name = h >= 4320 ? '8K' : h >= 2160 ? '4K' : `${h}p`;
  return fps && fps > 30 ? `${name}${h >= 2160 ? ' ' : ''}${Math.round(fps)}` : name;
}
