// The player screen: on-screen controls, seeking, SponsorBlock, chapters, queue/autoplay,
// suggestions, description, comments, live chat, sleep timer and the rest of SmartTube's player.

import { el, esc, fmtTime, fmtCount, fmtViews, timeAgo, parseChapters, linkify, clamp } from '../util.js';
import { api, filterItems } from '../api/index.js';
import { sponsorSegments, dislikes } from '../api/extras.js';
import { row, staticRow, showMenu, showPanel, toast, takeQueue, setQueue, openItem, addToPlaylistMenu, shareItem } from '../ui.js';
import { go, back } from '../router.js';
import { icon } from '../icons.js';
import { pushKeyHandler, focusEl, activeScope, isTextInput } from '../nav.js';
import { getSettings, setSetting, history, playlists, subs, hasBackend, SB_CATEGORIES, PLAYER_BUTTONS, WATCH_LATER } from '../store.js';
import { EmbedPlayer } from '../player/embed.js';
import { NativePlayer } from '../player/native.js';

const SLEEP = { 0: 'Off', 15: '15 minutes', 30: '30 minutes', 45: '45 minutes', 60: '1 hour', 90: '1.5 hours', 120: '2 hours', end: 'End of this video' };
let sleepUntil = null; // survives moving to the next video
let sleepAtEnd = false;

export default async function watchView({ root, query }) {
  const id = query.v;
  if (!id) return back();
  const s = getSettings();
  const ps = s.player;
  document.body.classList.add('watching');

  root.classList.add('player-view', 'scope');
  root.innerHTML = `
    <div class="stage"><div class="video-host"></div></div>
    <div class="screen-off" hidden><p>Screen off · press any key</p></div>
    <div class="click-layer"></div>
    <div class="player-spinner"><div class="spinner"></div></div>
    <div class="status-flash" aria-hidden="true"></div>
    <div class="sb-prompt" hidden><button class="btn focusable nofocus"></button></div>
    <div class="player-error" hidden></div>
    <div class="osd">
      <div class="osd-top">
        <div class="osd-title"><h1></h1><p class="sub"></p></div>
        <div class="osd-clock"></div>
      </div>
      <div class="osd-bottom">
        <div class="chapter-name"></div>
        <div class="seekbar focusable" tabindex="0" role="slider" aria-label="Seek" aria-valuemin="0">
          <div class="track"><div class="buffered"></div><div class="played"></div><div class="marks"></div><div class="knob"></div></div>
          <div class="seek-tip" hidden></div>
        </div>
        <div class="times"><span class="t-cur">0:00</span><span class="t-info"></span><span class="t-dur"></span></div>
        <div class="buttons" role="toolbar" aria-label="Player controls" data-nav-memory></div>
        <div class="player-rows" data-scroll-start></div>
      </div>
    </div>
    <div class="upnext" hidden></div>`;

  const $ = (sel) => root.querySelector(sel);
  const host = $('.video-host');
  const osd = $('.osd');
  const seekbar = $('.seekbar');
  const btnBar = $('.buttons');
  const rowsEl = $('.player-rows');
  const spinner = $('.player-spinner');

  // ---------- State ----------
  let video = { type: 'video', id, title: '', channelTitle: '', channelId: '' };
  const histEntry = history.get(id);
  if (histEntry) Object.assign(video, { title: histEntry.title, channelTitle: histEntry.channelTitle, channelId: histEntry.channelId, thumb: histEntry.thumb, duration: histEntry.duration });
  let player = null;
  let segments = [];
  let chapters = [];
  let votes = null;
  let related = null;
  let relatedPromise = null;
  const skipped = new Set();
  let mutedBySegment = false;
  let osdVisible = true;
  let hideTimer = null;
  let scrubTarget = null;
  let scrubTimer = null;
  let scrubRepeat = 0;
  let lastSave = 0;
  let destroyed = false;
  let wakeLock = null;
  let upnextTimer = null;
  let chatStop = null;
  let started = false;
  let activePrompt = null;

  // Queue: where "next" comes from.
  let queue = takeQueue(id);
  if (!queue && query.list?.startsWith('local:')) {
    const p = playlists.get(query.list.slice(6));
    if (p) queue = { items: p.videos, index: Math.max(0, p.videos.findIndex((v) => v.id === id)), title: p.name, sourceId: query.list };
  }
  const queueReady = (async () => {
    if (queue || !query.list || !hasBackend()) return;
    try {
      const items = [];
      let next;
      for (let i = 0; i < 4; i++) {
        const res = await api().playlistItems(query.list, next);
        items.push(...res.items);
        next = res.next;
        if (!next || items.some((v) => v.id === id)) break;
      }
      const pl = await api().playlist(query.list).catch(() => null);
      queue = { items, index: Math.max(0, items.findIndex((v) => v.id === id)), title: pl?.title || 'Playlist', sourceId: query.list };
      renderRows();
      paintTitle();
    } catch {}
  })();

  // ---------- Engine ----------
  const wantNative = ps.engine === 'native' || (ps.engine === 'auto' && s.backend === 'invidious');
  const canNative = s.backend === 'invidious' && !!s.invidiousInstance;
  if (ps.engine === 'native' && !canNative) toast('The built-in player needs an Invidious source. Using the YouTube player.', { timeout: 4000 });
  const useNative = wantNative && canNative;

  const hist = history.get(id);
  let start = query.t != null ? Number(query.t) : 0;
  if (query.t == null && ps.resume && hist?.position > 15 && hist.duration && hist.position < hist.duration * 0.95) start = hist.position;

  // ---------- Rendering helpers ----------
  function paintTitle() {
    $('.osd-title h1').textContent = video.title || '';
    const parts = [video.channelTitle, video.views != null ? fmtViews(video.views, video.isLive) : '', video.published ? timeAgo(video.published) : ''];
    if (queue) parts.push(`${queue.title} · ${queue.index + 1}/${queue.items.length}`);
    $('.osd-title .sub').textContent = parts.filter(Boolean).join(' · ');
    document.title = video.title ? `${video.title} · SmartTube Web` : 'SmartTube Web';
  }

  function flash(name) {
    const f = $('.status-flash');
    f.innerHTML = icon(name);
    f.classList.remove('show');
    void f.offsetWidth;
    f.classList.add('show');
  }

  function showOSD(focusTarget) {
    if (!osdVisible) {
      osdVisible = true;
      root.classList.remove('osd-hidden');
    }
    if (focusTarget) focusEl(focusTarget, { instant: true });
    else if (!osd.contains(document.activeElement)) focusEl(btnBar.querySelector('[data-b="play"]') || btnBar.firstElementChild || seekbar, { instant: true });
    armHide();
  }

  function hideOSD() {
    if (activeScope() !== root) return;
    osdVisible = false;
    root.classList.add('osd-hidden');
    clearTimeout(hideTimer);
    rowsEl.classList.remove('expanded');
    if (osd.contains(document.activeElement)) document.activeElement.blur();
  }

  function armHide() {
    clearTimeout(hideTimer);
    const t = Number(ps.osdTimeout);
    if (!t || !player || player.paused) return;
    const inRows = rowsEl.contains(document.activeElement);
    hideTimer = setTimeout(() => {
      if (!player?.paused && activeScope() === root && !scrubTarget) hideOSD();
    }, t * 1000 * (inRows ? 3 : 1));
  }

  // ---------- Buttons ----------
  const BTN = {
    prev: { ic: 'prev', label: 'Previous', run: () => playPrev() },
    rewind: { ic: 'rewind', label: 'Rewind', run: () => seekBy(-ps.seekStep) },
    play: { ic: () => (player?.paused ? 'play' : 'pause'), label: () => (player?.paused ? 'Play' : 'Pause'), run: () => togglePlay() },
    forward: { ic: 'forward', label: 'Fast forward', run: () => seekBy(ps.seekStep) },
    next: { ic: 'next', label: 'Next', run: () => playNext(true) },
    repeat: { ic: () => ({ off: 'repeat', one: 'repeatOne', list: 'repeatList' })[ps.repeat], label: () => `Repeat: ${{ off: 'off', one: 'this video', list: 'list' }[ps.repeat]}`, on: () => ps.repeat !== 'off', run: () => cycleRepeat() },
    speed: { ic: 'speed', label: 'Speed', text: () => (player && player.rate !== 1 ? player.rate + '×' : ''), run: () => speedMenu() },
    quality: { ic: 'hd', label: 'Quality', text: () => player?.qualityLabel || '', run: () => qualityMenu() },
    captions: { ic: 'cc', label: 'Subtitles', on: () => !!player?.captionsOn, run: () => captionsMenu() },
    like: { ic: 'like', label: 'Like', on: () => isLiked(), text: () => [votes?.likes ?? video.likes, votes?.dislikes].filter((x) => x != null).map(fmtCount).join(' / '), run: () => toggleLike() },
    subscribe: { ic: 'bell', label: () => (subs.has(video.channelId) ? 'Subscribed' : 'Subscribe'), on: () => subs.has(video.channelId), run: () => toggleSub() },
    playlist: { ic: 'playlistAdd', label: 'Add to playlist', run: () => addToPlaylistMenu(video) },
    later: { ic: 'later', label: 'Watch later', on: () => playlists.has(WATCH_LATER, id), run: () => (toast(playlists.toggle(WATCH_LATER, video) ? 'Added to Watch later' : 'Removed from Watch later'), paintButtons()) },
    info: { ic: 'info', label: 'Description', run: () => descriptionPanel() },
    chapters: { ic: 'chapters', label: 'Chapters', show: () => chapters.length > 0, run: () => chaptersMenu() },
    comments: { ic: 'comments', label: 'Comments', show: () => !video.isLive && hasBackend(), run: () => commentsPanel() },
    chat: { ic: 'chat', label: 'Live chat', show: () => !!video.liveChatId, run: () => chatPanel() },
    sponsor: { ic: 'shield', label: 'SponsorBlock', on: () => s.sponsorblock.enabled && segments.length > 0, run: () => sponsorMenu() },
    sleep: { ic: 'timer', label: 'Sleep timer', on: () => !!sleepUntil || sleepAtEnd, run: () => sleepMenu() },
    screen: { ic: 'screen', label: 'Screen off', run: () => screenOff(true) },
    pip: { ic: 'pip', label: 'Picture-in-picture', show: () => !!player?.supportsPip, run: () => player.pip().catch(() => toast('Picture-in-picture is not available here')) },
    fullscreen: { ic: 'fullscreen', label: 'Fullscreen', run: () => toggleFullscreen() },
    more: { ic: 'more', label: 'More', run: () => moreMenu() },
  };
  const val = (x) => (typeof x === 'function' ? x() : x);

  function paintButtons() {
    const focusedKey = document.activeElement?.dataset?.b;
    btnBar.innerHTML = '';
    const enabled = new Set(ps.buttons);
    enabled.add('play');
    for (const k of Object.keys(PLAYER_BUTTONS)) {
      const b = BTN[k];
      if (!b || !enabled.has(k) || (b.show && !b.show())) continue;
      const text = b.text ? b.text() : '';
      const n = el(`<button class="pbtn focusable${b.on?.() ? ' on' : ''}${k === 'play' ? ' main' : ''}" data-b="${k}" aria-label="${esc(val(b.label))}" title="${esc(val(b.label))}">${icon(val(b.ic))}${text ? `<span>${esc(text)}</span>` : ''}</button>`);
      n.addEventListener('click', () => {
        b.run();
        armHide();
      });
      btnBar.appendChild(n);
    }
    if (focusedKey) {
      const again = btnBar.querySelector(`[data-b="${focusedKey}"]`);
      if (again) again.focus({ preventScroll: true });
    }
  }

  // ---------- Playback actions ----------
  function togglePlay() {
    if (!player) return;
    if (player.ended) player.seek(0);
    flash(player.paused ? 'play' : 'pause');
    player.toggle();
  }

  function seekTo(t) {
    if (!player) return;
    const d = player.duration || video.duration || 0;
    player.seek(d ? clamp(t, 0, d - 0.5) : Math.max(0, t));
    updateProgress();
  }

  function seekBy(delta) {
    seekTo((scrubTarget ?? player?.time ?? 0) + delta);
  }

  /** Arrow seeking previews the target and commits after a pause, accelerating when held. */
  function scrub(dir, repeat) {
    if (!player) return;
    scrubRepeat = repeat ? scrubRepeat + 1 : 0;
    const d = player.duration || 0;
    const step = ps.seekStep * (1 + Math.floor(scrubRepeat / 6));
    scrubTarget = clamp((scrubTarget ?? player.time) + dir * step, 0, Math.max(0, d - 1));
    updateProgress();
    clearTimeout(scrubTimer);
    scrubTimer = setTimeout(() => {
      if (scrubTarget != null) seekTo(scrubTarget);
      scrubTarget = null;
      seekbar.querySelector('.seek-tip').hidden = true;
      armHide();
    }, 550);
  }

  function cycleRepeat() {
    const next = { off: 'one', one: 'list', list: 'off' }[ps.repeat];
    setSetting('player.repeat', next);
    ps.repeat = next;
    toast({ off: 'Repeat off', one: 'Repeating this video', list: 'Repeating the list' }[next]);
    paintButtons();
  }

  function nextItem(wrap) {
    if (queue && queue.index + 1 < queue.items.length) return { item: queue.items[queue.index + 1], fromQueue: true };
    if (queue && wrap && ps.repeat === 'list' && queue.items.length) return { item: queue.items[0], fromQueue: true, wrapped: true };
    const rel = (related || []).find((v) => v.type === 'video' && v.id !== id && !v.isUpcoming && (history.progress(v.id) ?? 0) < 0.9);
    return rel ? { item: rel, fromQueue: false } : null;
  }

  function goVideo(item, fromQueue, index) {
    if (fromQueue && queue) setQueue(queue.items, index, queue.title, queue.sourceId);
    const p = new URLSearchParams({ v: item.id });
    if (fromQueue && query.list) p.set('list', query.list);
    go(`#/watch?${p}`, { replace: true });
  }

  async function playNext(manual) {
    let n = nextItem(true);
    if (!n && !related) {
      await loadRelated();
      n = nextItem(true);
    }
    if (!n) {
      if (manual) toast('Nothing to play next');
      return false;
    }
    const idx = n.fromQueue ? (n.wrapped ? 0 : queue.index + 1) : 0;
    goVideo(n.item, n.fromQueue, idx);
    return true;
  }

  function playPrev() {
    if (player && player.time > 5) return seekTo(0);
    if (queue && queue.index > 0) return goVideo(queue.items[queue.index - 1], true, queue.index - 1);
    seekTo(0);
  }

  function toggleSub() {
    if (!video.channelId) return;
    toast(subs.toggle({ id: video.channelId, title: video.channelTitle, thumb: video.channelThumb }) ? `Subscribed to ${video.channelTitle}` : `Unsubscribed from ${video.channelTitle}`);
    paintButtons();
  }

  function likedList() {
    return playlists.all().find((p) => p.name === 'Liked videos');
  }
  function isLiked() {
    return !!likedList()?.videos.some((v) => v.id === id);
  }
  function toggleLike() {
    let p = likedList();
    if (!p) p = playlists.create('Liked videos');
    toast(playlists.toggle(p.id, video) ? 'Added to Liked videos' : 'Removed from Liked videos');
    paintButtons();
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else document.documentElement.requestFullscreen?.().catch(() => toast('Fullscreen is not available here'));
  }

  function screenOff(on) {
    $('.screen-off').hidden = !on;
    if (on) hideOSD();
  }

  // ---------- Menus ----------
  async function speedMenu() {
    const cur = player.rate;
    const c = await showMenu({ title: 'Playback speed', items: player.rates().map((r) => ({ label: r === 1 ? 'Normal (1×)' : r + '×', r, checked: r === cur })) });
    if (!c) return;
    player.setRate(c.r);
    setSetting('player.speed', c.r);
    paintButtons();
  }

  async function qualityMenu() {
    const list = player.qualities();
    if (!list.length) return toast('Quality is chosen automatically by YouTube for this video');
    const cur = player.quality;
    const c = await showMenu({
      title: 'Quality',
      subtitle: player.kind === 'embed' ? 'YouTube’s embedded player may override this choice.' : player.qualityLabel ? `Playing ${player.qualityLabel}` : '',
      items: list.map((q) => ({ label: q.label, q: q.id, checked: String(q.id) === String(cur) })),
    });
    if (!c) return;
    player.setQuality(c.q);
    setTimeout(paintButtons, 800);
  }

  async function captionsMenu() {
    const tracks = player.captionTracks();
    if (!tracks.length && player.kind === 'embed') {
      // The captions module loads lazily; turn it on and look again.
      player.setCaption(ps.captionsLang);
      await new Promise((r) => setTimeout(r, 700));
    }
    const list = player.captionTracks();
    if (!list.length) return toast('No subtitles for this video');
    const c = await showMenu({
      title: 'Subtitles',
      items: [{ label: 'Off', lang: null, checked: !player.captionsOn }, ...list.map((t) => ({ label: t.label, lang: t.lang, checked: player.captionsOn && player.captionLang === t.lang }))],
    });
    if (!c) return;
    player.setCaption(c.lang);
    setSetting('player.captions', !!c.lang);
    if (c.lang) setSetting('player.captionsLang', c.lang.split('-')[0]);
    paintButtons();
  }

  async function chaptersMenu() {
    const t = player?.time || 0;
    const cur = chapters.findLast((c) => c.start <= t);
    await showMenu({ title: 'Chapters', items: chapters.map((c) => ({ label: c.title, sub: fmtTime(c.start), checked: c === cur, action: () => seekTo(c.start) })) });
  }

  async function sponsorMenu() {
    const hl = segments.find((x) => x.category === 'poi_highlight');
    const items = [
      { label: s.sponsorblock.enabled ? 'Turn SponsorBlock off' : 'Turn SponsorBlock on', icon: 'shield', action: () => {
        setSetting('sponsorblock.enabled', !s.sponsorblock.enabled);
        s.sponsorblock.enabled = !s.sponsorblock.enabled;
        if (s.sponsorblock.enabled) loadSegments();
        else {
          segments = [];
          paintMarks();
        }
        paintButtons();
      } },
    ];
    if (hl) items.push({ label: 'Jump to highlight', icon: 'star', sub: fmtTime(hl.start), action: () => seekTo(hl.start) });
    if (segments.length) items.push({ divider: true, label: 'Segments in this video' });
    for (const x of segments.filter((x) => x.category !== 'poi_highlight')) items.push({ label: SB_CATEGORIES[x.category]?.label || x.category, sub: `${fmtTime(x.start)} – ${fmtTime(x.end)}`, action: () => seekTo(x.start) });
    if (!segments.length && s.sponsorblock.enabled) items.push({ label: 'No segments submitted for this video', disabled: true });
    items.push({ label: 'SponsorBlock settings', icon: 'settings', action: () => go('#/settings/sponsorblock') });
    await showMenu({ title: 'SponsorBlock', items });
  }

  async function sleepMenu() {
    const cur = sleepAtEnd ? 'end' : sleepUntil ? 'on' : '0';
    const c = await showMenu({
      title: 'Sleep timer',
      subtitle: sleepUntil ? `Pausing in ${fmtTime((sleepUntil - Date.now()) / 1000)}` : sleepAtEnd ? 'Pausing at the end of this video' : '',
      items: Object.entries(SLEEP).map(([k, l]) => ({ label: l, k, checked: k === cur })),
    });
    if (!c) return;
    sleepAtEnd = c.k === 'end';
    sleepUntil = c.k !== 'end' && c.k !== '0' ? Date.now() + Number(c.k) * 60000 : null;
    toast(c.k === '0' ? 'Sleep timer off' : `Sleep timer: ${c.label}`);
    paintButtons();
  }

  async function moreMenu() {
    const enabled = new Set(ps.buttons);
    const items = Object.entries(BTN)
      .filter(([k, b]) => k !== 'more' && !enabled.has(k) && (!b.show || b.show()))
      .map(([, b]) => ({ label: val(b.label), icon: val(b.ic), action: b.run }));
    items.push(
      { label: player?.muted ? 'Unmute' : 'Mute', icon: 'volume', action: () => player?.setMuted(!player.muted) },
      { label: 'Volume', icon: 'volume', sub: `${player?.volume ?? 100}%`, action: () => volumeMenu() },
      { label: 'Open channel', icon: 'account', action: () => video.channelId && go(`#/channel/${encodeURIComponent(video.channelId)}`) },
      { label: 'Share', icon: 'share', action: () => shareItem(video) },
      { label: 'Video statistics', icon: 'info', action: () => statsPanel() },
      { label: 'Mark as watched', icon: 'check', action: () => (history.markWatched(video), toast('Marked as watched')) },
      { label: 'Open on YouTube', icon: 'open', action: () => window.open(`https://www.youtube.com/watch?v=${id}&t=${Math.floor(player?.time || 0)}`, '_blank', 'noopener') },
      { label: 'Player settings', icon: 'settings', action: () => go('#/settings/player') },
    );
    await showMenu({ title: 'More', items });
  }

  async function volumeMenu() {
    const cur = player.volume;
    const c = await showMenu({ title: 'Volume', items: [100, 80, 60, 40, 20, 10, 0].map((v) => ({ label: v ? `${v}%` : 'Muted', v, checked: Math.abs(cur - v) < 5 })) });
    if (!c) return;
    player.setVolume(c.v);
    player.setMuted(c.v === 0);
    setSetting('player.volume', c.v);
  }

  // ---------- Panels ----------
  function descriptionPanel() {
    const body = el(`<div class="desc">
      <h2>${esc(video.title)}</h2>
      <button class="channel-link focusable">${video.channelThumb ? `<img alt="" src="${esc(video.channelThumb)}">` : icon('account')}<span>${esc(video.channelTitle)}</span></button>
      <p class="sub">${[video.views != null ? fmtViews(video.views, video.isLive) : '', video.published ? new Date(video.published).toLocaleDateString() : '', video.likes != null || votes ? `${fmtCount(votes?.likes ?? video.likes)} likes` : '', votes ? `${fmtCount(votes.dislikes)} dislikes` : ''].filter(Boolean).map(esc).join(' · ')}</p>
      <div class="prose focusable" tabindex="0">${video.description ? linkify(video.description) : '<p>No description.</p>'}</div>
      ${video.tags?.length ? `<p class="tags">${video.tags.slice(0, 20).map((t) => `#${esc(t)}`).join(' ')}</p>` : ''}
    </div>`);
    const { close } = showPanel('Description', body, { wide: true });
    body.querySelector('.channel-link').addEventListener('click', () => {
      close();
      if (video.channelId) go(`#/channel/${encodeURIComponent(video.channelId)}`);
    });
    body.addEventListener('click', (e) => {
      const t = e.target.closest('[data-seek]');
      if (t) {
        close();
        seekTo(Number(t.dataset.seek));
      }
    });
  }

  function statsPanel() {
    const st = { 'Video ID': id, ...(player?.stats() || {}), Duration: fmtTime(player?.duration), Position: fmtTime(player?.time), Volume: (player?.volume ?? '') + '%', 'SponsorBlock segments': segments.length, Source: api().name };
    const body = el(`<table class="stats">${Object.entries(st)
      .filter(([, v]) => v !== '' && v != null)
      .map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`)
      .join('')}</table>`);
    body.classList.add('focusable');
    body.tabIndex = 0;
    showPanel('Video statistics', body);
  }

  function commentsPanel() {
    let sort = 'relevance';
    let next;
    const body = el(`<div class="comments"><div class="c-tools"><button class="chip focusable" data-sort></button></div><div class="c-list"></div><button class="btn ghost focusable c-more" hidden>Load more comments</button></div>`);
    const list = body.querySelector('.c-list');
    const more = body.querySelector('.c-more');
    const sortBtn = body.querySelector('[data-sort]');
    const paintSort = () => (sortBtn.textContent = `Sort: ${sort === 'relevance' ? 'Top' : 'Newest'}`);
    const comment = (c, reply) =>
      `<div class="comment focusable${reply ? ' reply' : ''}" tabindex="0"><div class="c-av">${c.authorThumb ? `<img alt="" loading="lazy" src="${esc(c.authorThumb)}">` : ''}</div>
       <div><p class="c-head"><b>${esc(c.author)}</b> · ${esc(timeAgo(c.published))}${c.likes ? ` · ${icon('like')} ${fmtCount(c.likes)}` : ''}</p><p class="c-text">${esc(c.text)}</p>
       ${c.replyCount && !reply ? `<p class="sub">${c.replyCount} replies</p>` : ''}</div></div>`;
    async function load(reset) {
      if (reset) {
        next = undefined;
        list.innerHTML = '<div class="spinner"></div>';
      }
      more.hidden = true;
      try {
        const res = await api().comments(id, sort, next);
        if (reset) list.innerHTML = '';
        if (reset && !res.items.length) list.innerHTML = '<p class="sub">No comments, or comments are turned off.</p>';
        for (const c of res.items) {
          list.insertAdjacentHTML('beforeend', comment(c));
          for (const r of c.replies || []) list.insertAdjacentHTML('beforeend', comment(r, true));
        }
        next = res.next;
        more.hidden = !next;
      } catch (e) {
        list.innerHTML = `<p class="sub">${esc(e.message)}</p>`;
      }
    }
    sortBtn.addEventListener('click', () => {
      sort = sort === 'relevance' ? 'new' : 'relevance';
      paintSort();
      load(true);
    });
    more.addEventListener('click', () => load(false));
    paintSort();
    showPanel('Comments', body, { wide: true });
    load(true);
  }

  function chatPanel() {
    const body = el('<div class="chat"><div class="chat-list" tabindex="0" class="focusable"></div></div>');
    const list = body.querySelector('.chat-list');
    list.classList.add('focusable');
    const { close } = showPanel('Live chat', body);
    let next;
    let stopped = false;
    let timer;
    const tick = async () => {
      if (stopped) return;
      try {
        const res = await api().liveChat(video.liveChatId, next);
        next = res.next;
        for (const m of res.items) list.insertAdjacentHTML('beforeend', `<p class="chat-msg${m.owner ? ' owner' : m.mod ? ' mod' : ''}"><b>${esc(m.author)}</b> ${esc(m.text)}</p>`);
        while (list.children.length > 300) list.firstElementChild.remove();
        list.scrollTop = list.scrollHeight;
        timer = setTimeout(tick, Math.max(3000, res.interval));
      } catch (e) {
        list.insertAdjacentHTML('beforeend', `<p class="sub">${esc(e.message)}</p>`);
      }
    };
    chatStop = () => {
      stopped = true;
      clearTimeout(timer);
    };
    const obs = new MutationObserver(() => {
      if (!body.isConnected) {
        chatStop();
        obs.disconnect();
      }
    });
    obs.observe(document.body, { childList: true });
    tick();
    return close;
  }

  // ---------- Suggestions under the controls ----------
  function loadRelated() {
    if (related) return Promise.resolve(related);
    if (!hasBackend()) return Promise.resolve((related = []));
    relatedPromise ||= api()
      .related(video)
      .then((r) => (related = filterItems(r.items)))
      .catch(() => (related = []));
    return relatedPromise;
  }

  function renderRows() {
    rowsEl.innerHTML = '';
    const ctx = { onOpen: (item) => openFromRow(item) };
    if (queue) {
      const upcoming = queue.items.slice(queue.index + 1).concat(ps.repeat === 'list' ? queue.items.slice(0, queue.index) : []);
      if (upcoming.length) rowsEl.appendChild(staticRow(`Up next · ${queue.title}`, upcoming, { filter: false, ctx: { onOpen: (item) => goVideo(item, true, queue.items.indexOf(item)) } }));
    }
    if (!hasBackend()) return;
    rowsEl.appendChild(row({ title: 'Suggestions', load: async () => ({ items: await loadRelated(), next: null }), filter: false, ctx }));
    if (video.channelId) rowsEl.appendChild(row({ title: `More from ${video.channelTitle || 'this channel'}`, load: (n) => api().channelTab({ id: video.channelId, title: video.channelTitle }, 'videos', n), ctx: { ...ctx, hideChannel: true } }));
  }

  function openFromRow(item) {
    if (item.type === 'video') go(`#/watch?v=${item.id}`);
    else openItem(item);
  }

  // ---------- Progress, SponsorBlock, sleep, history ----------
  function paintMarks() {
    const marks = $('.marks');
    marks.innerHTML = '';
    const d = player?.duration || video.duration;
    if (!d) return;
    if (s.sponsorblock.markers)
      for (const x of segments) {
        const c = SB_CATEGORIES[x.category]?.color || '#fff';
        const w = x.category === 'poi_highlight' ? 0.4 : ((x.end - x.start) / d) * 100;
        marks.insertAdjacentHTML('beforeend', `<i class="sb" style="left:${(x.start / d) * 100}%;width:${w}%;background:${c}" title="${esc(SB_CATEGORIES[x.category]?.label || '')}"></i>`);
      }
    for (const c of chapters.slice(1)) marks.insertAdjacentHTML('beforeend', `<i class="ch" style="left:${(c.start / d) * 100}%"></i>`);
  }

  function updateProgress() {
    if (!player) return;
    const d = player.duration || video.duration || 0;
    const t = scrubTarget ?? player.time;
    const pct = d ? (t / d) * 100 : 0;
    $('.played').style.width = pct + '%';
    $('.knob').style.left = pct + '%';
    $('.buffered').style.width = player.buffered * 100 + '%';
    $('.t-cur').textContent = fmtTime(t);
    $('.t-dur').textContent = video.isLive ? 'LIVE' : fmtTime(d);
    seekbar.setAttribute('aria-valuemax', Math.floor(d));
    seekbar.setAttribute('aria-valuenow', Math.floor(t));
    seekbar.setAttribute('aria-valuetext', `${fmtTime(t)} of ${fmtTime(d)}`);
    const ch = chapters.findLast((c) => c.start <= t);
    $('.chapter-name').textContent = ch ? ch.title : '';
    const tip = seekbar.querySelector('.seek-tip');
    if (scrubTarget != null) {
      tip.hidden = false;
      tip.style.left = pct + '%';
      tip.textContent = fmtTime(scrubTarget) + (ch ? ` · ${ch.title}` : '');
    }
    const info = [];
    if (player.rate !== 1) info.push(player.rate + '×');
    if (sleepUntil) info.push(`${icon('timer')} ${fmtTime((sleepUntil - Date.now()) / 1000)}`);
    $('.t-info').innerHTML = info.join(' · ');
  }

  function checkSegments(t) {
    if (!s.sponsorblock.enabled || !segments.length || scrubTarget != null) return;
    let inMute = false;
    let prompt = null;
    for (const x of segments) {
      if (x.category === 'poi_highlight') continue;
      if (t < x.start || t >= x.end - 0.25) continue;
      const mode = s.sponsorblock.categories[x.category];
      if (mode === 'off') continue;
      if (x.action === 'mute') {
        inMute = true;
        continue;
      }
      if (mode === 'skip' && !skipped.has(x.uuid)) {
        skipped.add(x.uuid);
        const from = t;
        seekTo(x.end);
        toast(`Skipped: ${SB_CATEGORIES[x.category]?.label || x.category}`, { actionLabel: 'Undo', action: () => seekTo(Math.max(x.start, from - 1)) });
        return;
      }
      if (mode === 'notify') prompt = x;
    }
    if (inMute !== mutedBySegment) {
      mutedBySegment = inMute;
      player.setMuted(inMute);
    }
    const box = $('.sb-prompt');
    if (prompt !== activePrompt) {
      activePrompt = prompt;
      box.hidden = !prompt;
      if (prompt) box.querySelector('button').innerHTML = `${icon('skip')}<span>Skip ${esc(SB_CATEGORIES[prompt.category]?.label || prompt.category)} <small>(OK / S)</small></span>`;
    }
  }

  function skipPrompt() {
    if (!activePrompt) return false;
    skipped.add(activePrompt.uuid);
    seekTo(activePrompt.end);
    activePrompt = null;
    $('.sb-prompt').hidden = true;
    return true;
  }

  function tick() {
    if (!player || destroyed) return;
    updateProgress();
    const t = player.time;
    if (!player.paused) checkSegments(t);
    if (sleepUntil && Date.now() >= sleepUntil) {
      sleepUntil = null;
      player.pause();
      toast('Sleep timer: paused');
      paintButtons();
    }
    const now = Date.now();
    if (started && now - lastSave > 5000 && t > 0) {
      lastSave = now;
      history.setPosition(id, t, player.duration);
    }
    if (!player.paused && ps.autoplay && !related && !queue && player.duration && t > player.duration * 0.7) loadRelated();
    $('.osd-clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  const tickTimer = setInterval(tick, 250);

  // ---------- End of video ----------
  function onEnded() {
    history.setPosition(id, player.duration, player.duration);
    if (ps.repeat === 'one') {
      seekTo(0);
      player.play();
      return;
    }
    if (sleepAtEnd) {
      sleepAtEnd = false;
      toast('Sleep timer: stopped at the end of the video');
      showOSD();
      return;
    }
    const hasQueueNext = queue && (queue.index + 1 < queue.items.length || ps.repeat === 'list');
    if (!ps.autoplay && !hasQueueNext) return showOSD();
    loadRelated().then(() => {
      const n = nextItem(true);
      if (!n) return showOSD();
      if (!ps.endScreen) return playNext(false);
      showUpNext(n);
    });
  }

  function showUpNext(n) {
    const box = $('.upnext');
    let left = 8;
    box.innerHTML = `<div class="upnext-card"><p class="sub">Up next in <b class="count">${left}</b></p>
      <div class="un-body"><img alt="" src="${esc(n.item.thumb)}"><div><h3>${esc(n.item.title)}</h3><p class="sub">${esc(n.item.channelTitle || '')}</p></div></div>
      <div class="actions"><button class="btn focusable" data-now>${icon('play')}<span>Play now</span></button><button class="btn ghost focusable" data-cancel>Cancel</button></div></div>`;
    box.hidden = false;
    box.classList.add('scope');
    const stop = () => {
      clearInterval(upnextTimer);
      upnextTimer = null;
      box.hidden = true;
      box.classList.remove('scope');
      removeKeys();
    };
    const removeKeys = pushKeyHandler((a) => {
      if (a === 'back') {
        stop();
        showOSD();
        return true;
      }
      return false;
    });
    box.querySelector('[data-now]').addEventListener('click', () => {
      stop();
      playNext(false);
    });
    box.querySelector('[data-cancel]').addEventListener('click', () => {
      stop();
      showOSD();
    });
    focusEl(box.querySelector('[data-now]'), { instant: true });
    upnextTimer = setInterval(() => {
      left--;
      const c = box.querySelector('.count');
      if (c) c.textContent = left;
      if (left <= 0) {
        stop();
        playNext(false);
      }
    }, 1000);
  }

  // ---------- Errors ----------
  function showError(err) {
    spinner.hidden = true;
    const box = $('.player-error');
    box.hidden = false;
    box.classList.add('scope');
    box.innerHTML = `<div class="dialog"><h3>This video can’t be played here</h3><p>${esc(err.message)}</p>
      <div class="actions">
        <button class="btn focusable" data-yt>${icon('open')}<span>Open on YouTube</span></button>
        ${canNative && player?.kind === 'embed' ? `<button class="btn ghost focusable" data-native>Try built-in player</button>` : ''}
        <button class="btn ghost focusable" data-next>${icon('next')}<span>Next video</span></button>
        <button class="btn ghost focusable" data-back>Go back</button></div></div>`;
    box.querySelector('[data-yt]').addEventListener('click', () => window.open(`https://www.youtube.com/watch?v=${id}`, '_blank', 'noopener'));
    box.querySelector('[data-native]')?.addEventListener('click', () => {
      setSetting('player.engine', 'native');
      go(location.hash, { replace: true });
    });
    box.querySelector('[data-next]').addEventListener('click', () => playNext(true));
    box.querySelector('[data-back]').addEventListener('click', () => back());
    focusEl(box.querySelector('[data-yt]'), { instant: true });
  }

  // ---------- Keys ----------
  const removeKeys = pushKeyHandler((action, e) => {
    if (destroyed) return false;
    const scope = activeScope();
    if (!$('.screen-off').hidden) {
      screenOff(false);
      return true;
    }
    // Media keys work everywhere in the player.
    switch (action) {
      case 'playpause':
        togglePlay();
        return true;
      case 'play':
        player?.play();
        return true;
      case 'pause':
        player?.pause();
        return true;
      case 'stop':
        player?.pause();
        back();
        return true;
      case 'next':
        playNext(true);
        return true;
      case 'prev':
        playPrev();
        return true;
      case 'ff':
        osdVisible || showOSD(seekbar);
        scrub(1, e.repeat);
        return true;
      case 'rewind':
        osdVisible || showOSD(seekbar);
        scrub(-1, e.repeat);
        return true;
    }
    if (scope !== root) return false; // a menu or panel is open
    if (!osdVisible) {
      if (action === 'enter') {
        if (skipPrompt()) return true;
        togglePlay();
        showOSD();
        return true;
      }
      if (action === 'left' || action === 'right') {
        showOSD(seekbar);
        scrub(action === 'right' ? 1 : -1, e.repeat);
        return true;
      }
      if (action === 'up' || action === 'down') {
        showOSD();
        return true;
      }
      if (action === 'menu') {
        showOSD();
        moreMenu();
        return true;
      }
      return false; // back leaves the player
    }
    armHide();
    if (action === 'back') {
      if (rowsEl.classList.contains('expanded')) {
        rowsEl.classList.remove('expanded');
        focusEl(btnBar.querySelector('[data-b="play"]'), { instant: true });
        return true;
      }
      if (player && !player.paused) {
        hideOSD();
        return true;
      }
      return false;
    }
    if (document.activeElement === seekbar && (action === 'left' || action === 'right')) {
      scrub(action === 'right' ? 1 : -1, e.repeat);
      return true;
    }
    if (document.activeElement === seekbar && action === 'enter') {
      togglePlay();
      return true;
    }
    return false;
  });

  function onShortcut(e) {
    if (destroyed || e.ctrlKey || e.metaKey || e.altKey || isTextInput(e.target) || activeScope() !== root) return;
    const k = e.key;
    const map = {
      ' ': () => togglePlay(),
      k: () => togglePlay(),
      j: () => seekBy(-10),
      l: () => seekBy(10),
      f: () => toggleFullscreen(),
      m: () => player?.setMuted(!player.muted),
      c: () => {
        if (player?.captionsOn) player.setCaption(null);
        else {
          const tr = player?.captionTracks() || [];
          player?.setCaption((tr.find((t) => t.lang?.startsWith(ps.captionsLang)) || tr[0])?.lang || ps.captionsLang);
        }
        paintButtons();
      },
      i: () => player?.supportsPip && player.pip(),
      s: () => skipPrompt(),
      N: () => playNext(true),
      P: () => playPrev(),
      '>': () => adjustRate(1),
      '<': () => adjustRate(-1),
      '/': () => go('#/search'),
    };
    if (/^[0-9]$/.test(k) && player?.duration) {
      e.preventDefault();
      seekTo((player.duration * Number(k)) / 10);
      showOSD(seekbar);
      return;
    }
    const fn = map[k];
    if (!fn) return;
    if (k === ' ' && document.activeElement?.matches('button, .focusable') && osdVisible && document.activeElement !== seekbar) return;
    e.preventDefault();
    fn();
    showOSD();
  }

  function adjustRate(dir) {
    if (!player) return;
    const rates = player.rates();
    const i = rates.indexOf(player.rate);
    const r = rates[clamp((i < 0 ? rates.indexOf(1) : i) + dir, 0, rates.length - 1)];
    player.setRate(r);
    toast(`Speed ${r}×`, { timeout: 1200 });
    paintButtons();
  }
  document.addEventListener('keydown', onShortcut);

  // Mouse & touch
  const clickLayer = $('.click-layer');
  let clickTimer;
  clickLayer.addEventListener('click', () => {
    clearTimeout(clickTimer);
    clickTimer = setTimeout(() => {
      if (osdVisible && player && !player.paused) hideOSD();
      else {
        if (osdVisible) togglePlay();
        showOSD();
      }
    }, 220);
  });
  clickLayer.addEventListener('dblclick', () => {
    clearTimeout(clickTimer);
    toggleFullscreen();
  });
  let moveThrottle = 0;
  const onMouseMove = () => {
    const n = Date.now();
    if (n - moveThrottle < 300) return;
    moveThrottle = n;
    if (!osdVisible) {
      osdVisible = true;
      root.classList.remove('osd-hidden');
    }
    armHide();
  };
  root.addEventListener('mousemove', onMouseMove);
  seekbar.addEventListener('click', (e) => {
    const r = seekbar.querySelector('.track').getBoundingClientRect();
    const d = player?.duration || 0;
    if (d) seekTo(((e.clientX - r.left) / r.width) * d);
  });
  $('.sb-prompt button').addEventListener('click', () => skipPrompt());

  // Focusing the suggestion rows lifts them into view.
  rowsEl.addEventListener('focusin', () => rowsEl.classList.add('expanded'));
  btnBar.addEventListener('focusin', () => rowsEl.classList.remove('expanded'));
  seekbar.addEventListener('focusin', () => rowsEl.classList.remove('expanded'));

  // ---------- Media Session & wake lock ----------
  function mediaSession() {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: video.title, artist: video.channelTitle, artwork: video.thumb ? [{ src: video.poster || video.thumb, sizes: '480x360', type: 'image/jpeg' }] : [] });
      const h = {
        play: () => player?.play(),
        pause: () => player?.pause(),
        nexttrack: () => playNext(true),
        previoustrack: () => playPrev(),
        seekbackward: () => seekBy(-ps.seekStep),
        seekforward: () => seekBy(ps.seekStep),
        seekto: (d) => seekTo(d.seekTime),
      };
      for (const [k, fn] of Object.entries(h)) navigator.mediaSession.setActionHandler(k, fn);
    } catch {}
  }
  async function lockWake(on) {
    try {
      if (on && !wakeLock && navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen');
      else if (!on && wakeLock) {
        await wakeLock.release();
        wakeLock = null;
      }
    } catch {}
  }

  // ---------- Load data ----------
  async function loadSegments() {
    segments = await sponsorSegments(id);
    if (!destroyed) {
      paintMarks();
      paintButtons();
    }
  }

  paintTitle();
  paintButtons();
  showOSD(btnBar.querySelector('[data-b="play"]'));

  const detailsPromise = hasBackend()
    ? api()
        .video(id)
        .catch((e) => {
          if (useNative) throw e;
          console.warn(e);
          return null;
        })
    : Promise.resolve(null);

  loadSegments();
  dislikes(id).then((v) => {
    votes = v;
    if (!destroyed) paintButtons();
  });

  // Start playback without holding up the router.
  (async () => {
    try {
      if (useNative) {
        player = new NativePlayer(host, { quality: ps.quality, captions: ps.captions, captionsLang: ps.captionsLang });
      } else {
        player = new EmbedPlayer(host, { nocookie: ps.nocookie, captions: ps.captions, captionsLang: ps.captionsLang, lang: s.lang, quality: ps.quality });
      }
      player
        .on('play', () => {
          spinner.hidden = true;
          if (!started) {
            started = true;
            history.record(video, player.time, player.duration || video.duration);
          }
          paintButtons();
          armHide();
          lockWake(true);
          if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
        })
        .on('pause', () => {
          paintButtons();
          if (osdVisible) clearTimeout(hideTimer);
          else showOSD();
          lockWake(false);
          if (started) history.setPosition(id, player.time, player.duration);
          if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
        })
        .on('buffering', () => (spinner.hidden = false))
        .on('ended', () => {
          paintButtons();
          onEnded();
        })
        .on('error', (err) => showError(err))
        .on('tracks', () => paintButtons())
        .on('rate', () => paintButtons())
        .on('quality', () => paintButtons())
        .on('ready', () => {
          spinner.hidden = true;
          if (ps.speed !== 1) player.setRate(ps.speed);
          if (ps.volume !== 100) player.setVolume(ps.volume);
          paintMarks();
        });

      if (useNative) {
        const details = await detailsPromise;
        if (destroyed) return;
        Object.assign(video, details);
        if (details.related?.length) related = filterItems(details.related);
        await player.load(details, start);
      } else {
        player.load(id, start).catch((e) => showError(e));
        const details = await detailsPromise;
        if (destroyed) return;
        if (details) Object.assign(video, details);
      }
    } catch (e) {
      if (!destroyed) showError(e);
    }
    if (destroyed) return;

    if (video.embeddable === false && player?.kind === 'embed') toast('The owner may block playback outside YouTube.', { timeout: 3000 });
    chapters = parseChapters(video.description, video.duration);
    paintTitle();
    paintButtons();
    paintMarks();
    mediaSession();
    if (started) history.record(video, player.time, player.duration || video.duration);
    await queueReady;
    if (!destroyed) renderRows();
  })();

  return {
    destroy() {
      destroyed = true;
      clearInterval(tickTimer);
      clearInterval(upnextTimer);
      clearTimeout(hideTimer);
      clearTimeout(scrubTimer);
      chatStop?.();
      if (player && started) {
        const t = player.time;
        const d = player.duration;
        if (t > 0) history.setPosition(id, player.ended ? d : t, d);
      }
      player?.destroy();
      removeKeys();
      document.removeEventListener('keydown', onShortcut);
      lockWake(false);
      document.body.classList.remove('watching');
      document.title = 'SmartTube Web';
      if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = null;
        navigator.mediaSession.playbackState = 'none';
      }
    },
  };
}
