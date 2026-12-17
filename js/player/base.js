// Common shape for the two player engines.

export class BasePlayer {
  constructor() {
    this.handlers = {};
  }
  on(ev, fn) {
    (this.handlers[ev] ||= []).push(fn);
    return this;
  }
  emit(ev, ...a) {
    (this.handlers[ev] || []).forEach((fn) => fn(...a));
  }
  toggle() {
    this.paused ? this.play() : this.pause();
  }
}

export const QUALITY_LABEL = {
  highres: '4320p',
  hd2880: '2880p',
  hd2160: '2160p',
  hd1440: '1440p',
  hd1080: '1080p',
  hd720: '720p',
  large: '480p',
  medium: '360p',
  small: '240p',
  tiny: '144p',
  auto: 'Auto',
};

export const HEIGHT_TO_YT = { 4320: 'highres', 2160: 'hd2160', 1440: 'hd1440', 1080: 'hd1080', 720: 'hd720', 480: 'large', 360: 'medium', 240: 'small', 144: 'tiny' };
