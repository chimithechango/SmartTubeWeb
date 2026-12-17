// Shorts: a full-height vertical feed, one short per screen, that snaps between videos
// with the mouse wheel, touch swipes, the arrow keys / D-pad or the on-screen arrows.
// Only the short on screen plays; it loops like on YouTube.

import { el, esc, fmtCount } from '../util.js';
import { api, filterItems } from '../api/index.js';
import { dislikes } from '../api/extras.js';
import { emptyState, toast, takeQueue, shareItem, itemMenu, openComments, isLikedVideo, toggleLikedVideo } from '../ui.js';
import { go } from '../router.js';
import { icon } from '../icons.js';
import { pushKeyHandler, focusEl, activeScope } from '../nav.js';
import { getSettings, hasBackend, history, subs } from '../store.js';
import { EmbedPlayer } from '../player/embed.js';
import { NativePlayer, nativeUnreliable, noteNativeFailure } from '../player/native.js';

const PRELOAD_AHEAD = 4; // fetch the next page when this close to the end

export default function shortsView({ root, query }) {
  root.classList.add('shorts-view');
  if (!hasBackend()) {
    root.classList.add('shorts-empty');
    root.appendChild(emptyState({ title: 'No video source yet', text: 'Connect a video source in Settings to watch Shorts.', action: () => go('#/settings/source'), actionLabel: 'Set up a video source', icon: 'shorts' }));
    return;
  }

  const s = getSettings();
  const ps = s.player;
  let useNative = s.backend === 'invidious' && !!s.invidiousInstance && (ps.engine === 'native' || (ps.engine === 'auto' && !nativeUnreliable()));

  root.innerHTML = `
    <div class="shorts-feed" role="feed" aria-label="Shorts" aria-busy="true"><div class="shorts-stage" hidden><div class="shorts-stage-host"></div></div><div class="shorts-list"></div><div class="shorts-foot"></div></div>
    <div class="shorts-nav" aria-label="Change short">
      <button class="snav-btn focusable" data-dir="-1" aria-label="Previous short" title="Previous (↑)">${icon('up')}</button>
      <button class="snav-btn focusable" data-dir="1" aria-label="Next short" title="Next (↓)">${icon('down')}</button>
    </div>`;
  const feed = root.querySelector('.shorts-feed');
  const listEl = root.querySelector('.shorts-list');
  const foot = root.querySelector('.shorts-foot');
  const navUp = root.querySelector('[data-dir="-1"]');
  const navDown = root.querySelector('[data-dir="1"]');
  const stage = root.querySelector('.shorts-stage');
  const stageHost = stage.firstElementChild;

  const STALL_MS = 15000;
  let stallTimer = 0;
  const items = [];
  const seen = new Set();
  let next;
  let loading = false;
  let exhausted = false;
  let active = -1;
  let player = null;
  let playerFor = null; // slide the player belongs to
  let started = false;
  let muted = false; // sticky across shorts, like YouTube
  let destroyed = false;
  let hidden = false;
  let progressRaf = 0;

  // ---------- Feed data ----------
  function addItems(list) {
    const fresh = filterItems(list, { keepShorts: true }).filter((v) => v.type === 'video' && !v.isLive && !v.isUpcoming && !seen.has(v.id));
    for (const v of fresh) {
      seen.add(v.id);
      items.push(v);
      listEl.appendChild(slide(v, items.length - 1));
    }
    paintNav();
    return fresh.length;
  }

  async function loadMore() {
    if (loading || exhausted) return;
    loading = true;
    feed.setAttribute('aria-busy', 'true');
    foot.innerHTML = '<div class="spinner"></div>';
    try {
      // Skip pages that are all filtered out, but don't loop forever.
      for (let tries = 0; tries < 3; tries++) {
        // Continue from the short that was opened, where the source supports it.
        const res = await api().shorts(next, next ? undefined : startId);
        if (destroyed) return;
        next = res.next;
        if (!next) exhausted = true;
        if (addItems(res.items) || exhausted) break;
      }
      foot.innerHTML = exhausted ? `<p>${items.length ? "You're all caught up" : 'No Shorts found.'}</p>` : '';
    } catch (e) {
      foot.innerHTML = `<p>${esc(e.message || 'Could not load Shorts.')}</p>`;
      if (items.length) toast(e.message || 'Could not load more Shorts.');
      exhausted = true;
    } finally {
      loading = false;
      feed.setAttribute('aria-busy', 'false');
      paintNav();
    }
    if (active < 0 && items.length) setActive(0, { focus: true });
  }

  // ---------- Slides ----------
  function slide(v, index) {
    const liked = isLikedVideo(v.id);
    const node = el(`<section class="short" aria-posinset="${index + 1}" aria-label="${esc(v.title)}">
      <div class="short-frame focusable" tabindex="0" role="button" aria-label="Play or pause: ${esc(v.title)}">
        <img class="short-poster" alt="" loading="${index < 2 ? 'eager' : 'lazy'}" src="https://i.ytimg.com/vi/${esc(v.id)}/oar2.jpg">
        <div class="short-host"></div>
        <div class="short-click"></div>
        <div class="short-top">
          <button class="sbtn-round focusable" data-act="play" aria-label="Pause">${icon('pause')}</button>
          <button class="sbtn-round focusable" data-act="mute" aria-label="Mute">${icon('volume')}</button>
        </div>
        <div class="short-flash" aria-hidden="true"></div>
        <div class="short-info">
          <div class="short-channel"></div>
          <p class="short-title"></p>
        </div>
        <div class="short-progress" aria-hidden="true"><i></i></div>
      </div>
      <div class="short-actions" role="toolbar" aria-label="Actions">
        <button class="sact focusable${liked ? ' on' : ''}" data-act="like" aria-pressed="${liked}" aria-label="Like"><span class="sact-ic">${icon('like')}</span><span class="sact-n" data-n="likes">${v.likes != null ? esc(fmtCount(v.likes)) : 'Like'}</span></button>
        <button class="sact focusable" data-act="dislike" aria-label="Dislikes"><span class="sact-ic">${icon('dislike')}</span><span class="sact-n" data-n="dislikes">Dislike</span></button>
        <button class="sact focusable" data-act="comments" aria-label="Comments"><span class="sact-ic">${icon('comments')}</span><span class="sact-n" data-n="comments">${v.comments != null ? esc(fmtCount(v.comments)) : 'Comments'}</span></button>
        <button class="sact focusable" data-act="share" aria-label="Share"><span class="sact-ic">${icon('share')}</span><span class="sact-n">Share</span></button>
        <button class="sact focusable" data-act="more" aria-label="More actions"><span class="sact-ic">${icon('more')}</span></button>
      </div>
    </section>`);
    node._item = v;
    const poster = node.querySelector('.short-poster');
    poster.onerror = () => {
      poster.onerror = null;
      poster.classList.add('wide');
      poster.src = v.poster || v.thumb || `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`;
    };
    paintInfo(node);
    node.addEventListener('click', (e) => onSlideClick(e, node));
    return node;
  }

  /** Channel row and title; filled in later for shorts that arrive with only an ID. */
  function paintInfo(node) {
    const v = node._item;
    const name = (v.channelTitle || '').replace(/^@/, '');
    const row = node.querySelector('.short-channel');
    row.innerHTML = name
      ? `${v.channelThumb ? `<button class="short-av focusable" data-act="channel" aria-label="Open channel ${esc(name)}"><img alt="" src="${esc(v.channelThumb)}"></button>` : `<button class="short-av focusable" data-act="channel" aria-label="Open channel ${esc(name)}"><span>${esc(name[0])}</span></button>`}
         <button class="short-chname focusable" data-act="channel">@${esc(name.replace(/\s+/g, ''))}</button>
         ${v.channelId ? '<button class="short-sub focusable" data-act="sub"></button>' : ''}`
      : '';
    node.querySelector('.short-title').textContent = v.title || '';
    node.setAttribute('aria-label', v.title || 'Short');
    node.querySelector('.short-frame').setAttribute('aria-label', `Play or pause: ${v.title || 'short'}`);
    paintSub(node);
  }

  function paintSub(node) {
    const b = node.querySelector('[data-act="sub"]');
    if (!b) return;
    const on = subs.has(node._item.channelId);
    b.textContent = on ? 'Subscribed' : 'Subscribe';
    b.classList.toggle('on', on);
  }

  function onSlideClick(e, node) {
    const index = slides().indexOf(node);
    const btn = e.target.closest('[data-act]');
    const v = node._item;
    if (!btn) {
      if (e.target.closest('.short-frame')) {
        if (index !== active) return scrollToIndex(index);
        togglePlay();
      }
      return;
    }
    e.stopPropagation();
    switch (btn.dataset.act) {
      case 'play':
        if (index !== active) return scrollToIndex(index);
        return togglePlay();
      case 'mute':
        muted = !muted;
        player?.setMuted(muted);
        paintControls();
        return;
      case 'channel':
        if (v.channelId) go(`#/channel/${encodeURIComponent(v.channelId)}?tab=shorts`);
        return;
      case 'sub': {
        const ch = { id: v.channelId, title: v.channelTitle };
        toast(subs.toggle(ch) ? `Subscribed to ${ch.title}` : `Unsubscribed from ${ch.title}`);
        slides().forEach((n) => n._item.channelId === v.channelId && paintSub(n));
        return;
      }
      case 'like': {
        const on = toggleLikedVideo(v);
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-pressed', on);
        return;
      }
      case 'dislike':
        toast('Dislikes are not sent to YouTube; the count comes from Return YouTube Dislike.');
        return;
      case 'comments':
        player?.pause();
        openComments(v.id);
        return;
      case 'share':
        shareItem(v);
        return;
      case 'more':
        player?.pause();
        itemMenu(v);
        return;
    }
  }

  const slides = () => Array.from(listEl.children);

  /** The slide whose top is nearest the feed's scroll position. */
  function indexInView() {
    const list = slides();
    const top = feed.scrollTop;
    let best = -1;
    let bestD = Infinity;
    list.forEach((n, i) => {
      const d = Math.abs(n.offsetTop - top);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  }

  function scrollToIndex(i, { focus = true } = {}) {
    const list = slides();
    if (i < 0 || i >= list.length) {
      if (i >= list.length) loadMore();
      return false;
    }
    const behavior = document.body.classList.contains('no-anim') || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    feed.scrollTo({ top: list[i].offsetTop, behavior });
    setActive(i, { focus });
    return true;
  }

  function setActive(i, { focus = false } = {}) {
    const list = slides();
    const node = list[i];
    if (!node) return;
    if (focus) {
      const cur = document.activeElement;
      // Keep focus in the same place (frame or action column) as the user moves.
      const sameAct = cur?.dataset?.act && cur.closest('.short-actions') && node.querySelector(`.short-actions [data-act="${cur.dataset.act}"]`);
      focusEl(sameAct || node.querySelector('.short-frame'), { instant: true });
    }
    if (i === active && playerFor === node) return;
    active = i;
    list.forEach((n, j) => n.classList.toggle('active', j === i));
    paintNav();
    if (items.length - i <= PRELOAD_AHEAD) loadMore();
    if (!hidden) startPlayer(node);
  }

  function paintNav() {
    navUp.disabled = active <= 0;
    navDown.disabled = exhausted && active >= items.length - 1;
  }

  // ---------- Playback ----------
  // One player for the whole feed. It lives inside the scrolling feed, behind the slides, placed
  // under the frame of the short it plays, so it scrolls along with that short and is never hidden.
  // Changing short moves it and swaps the video inside it, instead of building a new YouTube
  // player (and re-running its whole script) for every swipe.
  function placeStage() {
    if (!playerFor) return;
    const f = playerFor.querySelector('.short-frame').getBoundingClientRect();
    const r = feed.getBoundingClientRect();
    Object.assign(stage.style, {
      top: `${f.top - r.top + feed.scrollTop}px`,
      left: `${f.left - r.left + feed.scrollLeft}px`,
      width: `${f.width}px`,
      height: `${f.height}px`,
    });
  }

  /** Detach the player from its slide (the player itself keeps running for the next short). */
  function releaseSlide() {
    cancelAnimationFrame(progressRaf);
    clearTimeout(stallTimer);
    if (player && started && playerFor?._item) {
      const t = player.time;
      const d = player.duration;
      if (t > 0) history.setPosition(playerFor._item.id, t, d);
    }
    if (playerFor) {
      playerFor.classList.remove('playing', 'started', 'buffering');
      playerFor.querySelector('.short-progress i').style.width = '0';
    }
    playerFor = null;
    started = false;
  }

  function stopPlayer() {
    releaseSlide();
    player?.destroy();
    player = null;
    stage.hidden = true;
  }

  function createPlayer() {
    const p = useNative
      ? new NativePlayer(stageHost, { quality: ps.quality, captions: ps.captions, captionsLang: ps.captionsLang, progressiveFirst: true })
      : new EmbedPlayer(stageHost, { nocookie: ps.nocookie, captions: ps.captions, captionsLang: ps.captionsLang, lang: s.lang, quality: ps.quality });
    const mine = () => player === p && !destroyed && playerFor;
    p.on('play', () => {
      if (!mine()) return;
      const node = playerFor;
      node.classList.add('playing', 'started');
      node.classList.remove('buffering');
      clearTimeout(stallTimer);
      if (!started) {
        started = true;
        history.record(node._item, p.time, p.duration || node._item.duration);
      }
      paintControls();
      tickProgress();
    })
      .on('pause', () => mine() && (playerFor.classList.remove('playing'), paintControls()))
      .on('buffering', () => mine() && playerFor.classList.add('buffering'))
      .on('ended', () => {
        // Shorts loop.
        if (!mine()) return;
        history.setPosition(playerFor._item.id, p.duration, p.duration);
        p.seek(0);
        p.play();
      })
      .on('error', (err) => {
        if (!mine()) return;
        if (p.kind === 'native' && !(p.time > 0)) return fallBackToEmbed(playerFor, err);
        clearTimeout(stallTimer);
        playerFor.classList.remove('buffering');
        showError(playerFor, err);
      })
      .on('ready', () => {
        if (!mine()) return;
        if (muted) p.setMuted(true);
        else if (ps.volume !== 100) p.setVolume(ps.volume);
      });
    return p;
  }

  async function startPlayer(node) {
    if (playerFor === node && player) return;
    releaseSlide();
    const v = node._item;
    playerFor = node;
    node.classList.add('buffering');
    node.querySelector('.short-host').replaceChildren();
    fillDetails(node);
    // Get the next shorts' titles and channels ready before they scroll in.
    setTimeout(() => {
      for (let n = node.nextElementSibling, k = 0; n && k < 2 && !destroyed; n = n.nextElementSibling, k++) fillDetails(n);
    }, 800);
    document.title = v.title ? `${v.title} · Shorts · SmartTube Web` : 'Shorts · SmartTube Web';
    placeStage();
    stage.hidden = false;

    const reuse = !!player && !useNative;
    if (!reuse) {
      player?.destroy();
      player = createPlayer();
    }
    const p = player;
    const current = () => player === p && playerFor === node && !destroyed;
    try {
      if (useNative) {
        const details = await api().video(v.id);
        if (!current()) return;
        Object.assign(v, details, { type: 'video' });
        await p.load(details, 0);
      } else if (reuse) {
        await p.switchTo(v.id, 0);
      } else {
        await p.load(v.id, 0);
      }
    } catch (e) {
      if (!current()) return;
      if (useNative) fallBackToEmbed(node, e);
      else showError(node, e);
      return;
    }
    if (!current()) return;
    if (muted) p.setMuted(true);
    paintControls();
    // Browsers may block autoplay with sound until the user interacts; fall back to muted.
    setTimeout(() => {
      if (current() && p.paused && !node.classList.contains('started')) {
        muted = true;
        p.setMuted(true);
        p.play();
        paintControls();
      }
    }, 1500);
    // Never leave a short spinning forever: if it hasn't started after a while, say so.
    clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      if (current() && !node.classList.contains('started')) {
        node.classList.remove('buffering');
        showError(node, { message: 'This short is taking too long to start.' });
      }
    }, STALL_MS);
  }

  /** The Invidious server can't play shorts: use YouTube's player for the rest of the feed. */
  function fallBackToEmbed(node, err) {
    if (!useNative || destroyed) return;
    console.warn('Invidious playback failed, using the YouTube player:', err);
    toast('The Invidious server couldn’t play this short, so YouTube’s player is used instead.', { timeout: 4000 });
    useNative = false;
    noteNativeFailure();
    releaseSlide();
    player?.destroy();
    player = null;
    startPlayer(node);
  }

  function showError(node, err) {
    node.querySelector('.short-host').replaceChildren(
      el(`<div class="short-error"><p>${esc(err?.message || 'This short could not be played.')}</p><a class="btn focusable" href="https://www.youtube.com/shorts/${esc(node._item.id)}" target="_blank" rel="noopener">${icon('open')}<span>Open on YouTube</span></a></div>`),
    );
  }

  /** Fill in like/dislike/comment counts for the short on screen. */
  async function fillDetails(node) {
    if (node._filled) return;
    node._filled = true;
    const v = node._item;
    const set = (k, n) => {
      const t = node.querySelector(`[data-n="${k}"]`);
      if (t && n != null) t.textContent = fmtCount(n);
    };
    if (v.likes == null || v.comments == null || !v.title || !v.channelId) {
      const d = await api().video(v.id).catch(() => null);
      if (destroyed) return;
      if (d) {
        for (const k of ['title', 'channelTitle', 'channelId', 'channelThumb', 'likes', 'comments', 'views', 'published', 'description']) if (v[k] == null || v[k] === '') v[k] = d[k];
        paintInfo(node);
        if (playerFor === node && v.title) document.title = `${v.title} · Shorts · SmartTube Web`;
      }
    }
    set('likes', v.likes);
    set('comments', v.comments);
    const votes = await dislikes(v.id);
    if (votes) {
      if (v.likes == null) set('likes', votes.likes);
      set('dislikes', votes.dislikes);
    }
  }

  function paintControls() {
    if (!playerFor) return;
    const playBtn = playerFor.querySelector('[data-act="play"]');
    const paused = !player || player.paused;
    playBtn.innerHTML = icon(paused ? 'play' : 'pause');
    playBtn.setAttribute('aria-label', paused ? 'Play' : 'Pause');
    const muteBtn = playerFor.querySelector('[data-act="mute"]');
    muteBtn.innerHTML = icon(muted ? 'volumeOff' : 'volume');
    muteBtn.setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
  }

  function tickProgress() {
    cancelAnimationFrame(progressRaf);
    const bar = playerFor?.querySelector('.short-progress i');
    const step = () => {
      if (!player || !bar) return;
      const d = player.duration;
      bar.style.width = d ? `${Math.min(100, (player.time / d) * 100)}%` : '0';
      if (!player.paused) progressRaf = requestAnimationFrame(step);
    };
    step();
  }

  function togglePlay() {
    if (!player) {
      if (active >= 0) startPlayer(slides()[active]);
      return;
    }
    const wasPaused = player.paused;
    if (muted && wasPaused && !playerFor.classList.contains('started')) {
      // First tap after a blocked autoplay: start with sound.
      muted = false;
      player.setMuted(false);
    }
    player.toggle();
    const f = playerFor.querySelector('.short-flash');
    f.innerHTML = icon(wasPaused ? 'play' : 'pause');
    f.classList.remove('show');
    void f.offsetWidth;
    f.classList.add('show');
  }

  // ---------- Input ----------
  navUp.addEventListener('click', () => scrollToIndex(active - 1));
  navDown.addEventListener('click', () => scrollToIndex(active + 1));

  // While the feed moves, the player layer hides and the thumbnails show; when it settles, the
  // player lines up with the short in view. Also keeps focus on that short.
  let scrollTimer = 0;
  feed.addEventListener('scroll', () => {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      const i = indexInView();
      if (i >= 0 && i !== active) setActive(i, { focus: feed.contains(document.activeElement) });
    }, 120);
  }, { passive: true });

  // Mouse wheels and trackpads: one short per gesture. Left to the browser, a wheel notch is far
  // shorter than a short, so the snap pulls the feed straight back; and a trackpad flick would
  // fly past several shorts.
  let wheelAcc = 0;
  let wheelLast = 0;
  let wheelStep = 0;
  feed.addEventListener('wheel', (e) => {
    if (e.ctrlKey || Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
    e.preventDefault();
    const now = performance.now();
    const dy = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * feed.clientHeight : e.deltaY;
    // One gesture (wheel events less than 200 ms apart, trackpad momentum included) moves at
    // most one short.
    const gap = now - wheelLast;
    wheelLast = now;
    if (gap >= 200) {
      wheelAcc = 0;
      wheelStep = 0;
    }
    if (wheelStep) return;
    wheelAcc += dy;
    if (Math.abs(wheelAcc) < 30) return;
    const d = wheelAcc > 0 ? 1 : -1;
    wheelAcc = 0;
    wheelStep = now;
    scrollToIndex(active + d);
  }, { passive: false });
  // Keep the player under its short when the feed changes size (window resize, a phone's
  // address bar showing or hiding, the sidebar opening).
  const onResize = () => placeStage();
  window.addEventListener('resize', onResize);
  const resizeObs = window.ResizeObserver ? new ResizeObserver(onResize) : null;
  resizeObs?.observe(feed);

  const removeKeys = pushKeyHandler((action, e) => {
    if (hidden || destroyed || activeScope() !== document.body) return false;
    const cur = document.activeElement;
    const inView = root.contains(cur) || cur === document.body || !cur;
    if (!inView) return false;
    const inActions = cur?.closest?.('.short-actions, .short-info, .short-top');
    if (action === 'up' || action === 'down') {
      const d = action === 'down' ? 1 : -1;
      if (inActions) {
        // Move within the column; at its ends, change short.
        const group = Array.from(cur.closest('.short-actions, .short-info, .short-top').querySelectorAll('.focusable'));
        const j = group.indexOf(cur) + d;
        if (cur.closest('.short-actions') && group[j]) {
          focusEl(group[j], { instant: true });
          return true;
        }
      }
      if (cur?.classList?.contains('snav-btn')) {
        focusEl(d < 0 ? navUp : navDown, { instant: true });
        return true;
      }
      scrollToIndex(active + d);
      return true;
    }
    if (action === 'next' || action === 'ff') return scrollToIndex(active + 1), true;
    if (action === 'prev' || action === 'rewind') return scrollToIndex(active - 1), true;
    if (action === 'playpause') return togglePlay(), true;
    if (action === 'play') return player?.play(), true;
    if (action === 'pause' || action === 'stop') return player?.pause(), true;
    return false;
  });

  // Keyboard extras: Space plays/pauses, M mutes.
  function onKey(e) {
    if (hidden || destroyed || activeScope() !== document.body || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (e.key === ' ' && !(t?.tagName === 'BUTTON' || t?.tagName === 'A')) {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'm' || e.key === 'M') {
      muted = !muted;
      player?.setMuted(muted);
      paintControls();
    }
  }
  document.addEventListener('keydown', onKey);

  function onVisibility() {
    if (document.hidden) player?.pause();
  }
  document.addEventListener('visibilitychange', onVisibility);

  // ---------- Start ----------
  const startId = query.v;
  const handed = startId ? takeQueue(startId) : null;
  if (handed) {
    addItems(handed.items.slice(handed.index));
  } else if (startId) {
    const h = history.get(startId);
    addItems([{ type: 'video', id: startId, title: h?.title || '', channelTitle: h?.channelTitle || '', channelId: h?.channelId || '', thumb: h?.thumb || `https://i.ytimg.com/vi/${startId}/hqdefault.jpg` }]);
  }
  if (items.length) setActive(0, { focus: true });
  loadMore();

  return {
    hide() {
      hidden = true;
      stopPlayer();
      document.title = 'SmartTube Web';
    },
    show() {
      hidden = false;
      const node = slides()[active];
      if (node) {
        feed.scrollTop = node.offsetTop;
        startPlayer(node);
      }
    },
    destroy() {
      destroyed = true;
      clearTimeout(scrollTimer);
      stopPlayer();
      removeKeys();
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      resizeObs?.disconnect();
      document.title = 'SmartTube Web';
    },
  };
}
