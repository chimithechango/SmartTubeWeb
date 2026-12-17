// Shared UI pieces: cards, lazy rows, infinite grids, menus, dialogs, toasts and item actions.

import { esc, el, fmtTime, fmtViews, fmtCount, timeAgo } from './util.js';
import { icon } from './icons.js';
import { focusEl, focusFirst, pushKeyHandler } from './nav.js';
import { go } from './router.js';
import { getSettings, progressOf, subs, playlists, history, blocked, saved, WATCH_LATER } from './store.js';
import { api, filterItems, isShort } from './api/index.js';
import { dearrow } from './api/extras.js';

const itemOf = new WeakMap();
export const getItem = (node) => itemOf.get(node);

// ---------- Queue hand-off to the player ----------
let pendingQueue = null;
/** Remember the list a video was opened from, so the player can play through it. */
export function setQueue(items, index, title, sourceId) {
  pendingQueue = { items: items.filter((i) => i.type === 'video'), index, title, sourceId };
}
export function takeQueue(videoId) {
  const q = pendingQueue;
  pendingQueue = null;
  if (!q) return null;
  const idx = q.items.findIndex((v) => v.id === videoId);
  return idx >= 0 ? { ...q, index: idx } : null;
}

export function openItem(item, ctx = {}) {
  if (item.type === 'video') {
    if (ctx.list) setQueue(ctx.list, ctx.list.indexOf(item), ctx.listTitle, ctx.listId);
    const params = new URLSearchParams({ v: item.id });
    if (ctx.listId) params.set('list', ctx.listId);
    if (ctx.t != null) params.set('t', Math.floor(ctx.t));
    go(`#/watch?${params}`);
  } else if (item.type === 'channel') go(`#/channel/${encodeURIComponent(item.id)}`);
  else if (item.type === 'playlist') go(item.local ? `#/playlist/local/${item.id}` : `#/playlist/${encodeURIComponent(item.id)}`);
}

/** Open a video in the Shorts player, continuing through the list it came from. */
export function openShort(item, ctx = {}) {
  if (item.type !== 'video') return openItem(item, ctx);
  const list = ctx.list?.length ? ctx.list : [item];
  setQueue(list, list.indexOf(item), ctx.listTitle || 'Shorts');
  go(`#/shorts?v=${encodeURIComponent(item.id)}`);
}

// ---------- Cards ----------
/**
 * Start fetching a video's details as soon as the user shows they're about to open it (touch,
 * press, hover, or resting focus with the remote), so the watch page has them by the time it opens.
 * Not with the YouTube Data API, where each lookup spends the user's quota.
 */
function warmOnIntent(node, id) {
  let timer = 0;
  const warm = () => {
    clearTimeout(timer);
    if (getSettings().backend === 'youtube') return;
    api()
      .video(id)
      .catch(() => {});
  };
  const later = (ms) => () => {
    clearTimeout(timer);
    timer = setTimeout(warm, ms);
  };
  const cancel = () => clearTimeout(timer);
  // A touch that turns into a scroll is cancelled by the browser before the timer runs.
  node.addEventListener('pointerdown', (e) => (e.pointerType === 'touch' ? later(80)() : warm()), { passive: true });
  node.addEventListener('pointercancel', cancel);
  node.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && later(150)());
  node.addEventListener('pointerleave', cancel);
  node.addEventListener('focus', later(600));
  node.addEventListener('blur', cancel);
}

export function card(item, ctx = {}) {
  let node;
  if (item.type === 'channel') {
    node = el(`<div class="card card-channel focusable" tabindex="0" data-menu role="link" aria-label="${esc(item.title)}">
      <div class="avatar">${item.thumb ? `<img loading="lazy" alt="" src="${esc(item.thumb)}">` : `<span>${esc((item.title || '?')[0])}</span>`}</div>
      <div class="meta"><div class="title">${esc(item.title)}</div>
      <div class="sub">${item.subs != null ? esc(fmtCount(item.subs)) + ' subscribers' : ''}${subs.has(item.id) ? ' · Subscribed' : ''}</div></div>
    </div>`);
  } else if (item.type === 'playlist') {
    node = el(`<div class="card card-video card-playlist focusable" tabindex="0" data-menu role="link" aria-label="${esc(item.title)}">
      <div class="thumb">${item.thumb ? `<img loading="lazy" alt="" src="${esc(item.thumb)}">` : ''}
        <div class="pl-overlay">${icon('playlist')}<span>${item.count != null ? esc(item.count) + ' videos' : 'Playlist'}</span></div></div>
      <div class="meta"><div class="title">${esc(item.title)}</div><div class="sub">${esc(item.channelTitle || (item.local ? 'Your playlist' : ''))}</div></div>
    </div>`);
  } else {
    const p = progressOf(item.id);
    const badge = item.isLive ? '<span class="badge live">LIVE</span>' : item.isUpcoming ? '<span class="badge">UPCOMING</span>' : item.duration ? `<span class="badge">${fmtTime(item.duration)}</span>` : '';
    const sub = [item.views != null ? fmtViews(item.views, item.isLive) : '', item.published ? timeAgo(item.published) : item.publishedText || ''].filter(Boolean).join(' · ');
    node = el(`<div class="card card-video focusable${isShort(item) ? ' is-short' : ''}" tabindex="0" data-menu role="link" aria-label="${esc(item.title)}">
      <div class="thumb"><img loading="lazy" alt="" src="${esc(item.thumb)}">${badge}
        ${p != null && p > 0.01 ? `<div class="progress"><i style="width:${Math.max(3, p * 100)}%"></i></div>` : ''}</div>
      <div class="meta"><div class="title">${esc(item.title)}</div>
      ${ctx.hideChannel ? '' : `<div class="sub">${esc(item.channelTitle)}</div>`}<div class="sub">${esc(sub)}</div></div>
    </div>`);
    applyDeArrow(node, item);
  }
  itemOf.set(node, item);
  node.addEventListener('click', () => (ctx.onOpen ? ctx.onOpen(item, ctx) : openItem(item, ctx)));
  if (item.type === 'video' && item.id) warmOnIntent(node, item.id);
  const menu = (e) => {
    e.preventDefault();
    itemMenu(item, ctx);
  };
  node.addEventListener('longpress', menu);
  node.addEventListener('contextmenu', menu);
  return node;
}

function applyDeArrow(node, item) {
  const d = getSettings().dearrow;
  if (!d.titles && !d.thumbs) return;
  dearrow(item.id).then((b) => {
    if (!b) return;
    if (d.titles && b.title) node.querySelector('.title').textContent = b.title;
    if (d.thumbs && b.thumb) {
      const img = node.querySelector('.thumb img');
      const orig = img.src;
      img.onerror = () => {
        img.onerror = null;
        img.src = orig;
      };
      img.src = b.thumb;
    }
  });
}

function skeletons(n, cls = 'card-video') {
  return Array.from({ length: n }, () => `<div class="card ${cls} skeleton"><div class="thumb"></div><div class="meta"><div class="title"></div><div class="sub"></div></div></div>`).join('');
}

// ---------- Horizontal rows (lazy) ----------
/**
 * A titled row of cards. `load(next)` returns { items, next }.
 * Loads when scrolled near, and loads more when focus nears the end.
 */
export function row({ title, load, more, ctx = {}, filter = true, hideEmpty = true, emptyText = 'Nothing here yet.', eager = false, kind }) {
  const section = el(`<section class="row${kind === 'channels' ? ' row-channels' : ''}">
    <header><h2>${esc(title)}</h2>${more ? `<button class="link focusable see-all">See all</button>` : ''}</header>
    <div class="row-items" data-nav-memory role="list">${skeletons(6, kind === 'channels' ? 'card-channel' : 'card-video')}</div>
  </section>`);
  const list = section.querySelector('.row-items');
  if (more) section.querySelector('.see-all').addEventListener('click', more);
  let next;
  let loading = false;
  let started = false;
  let done = false;
  const all = [];

  async function fetchPage(first) {
    if (loading || done) return;
    loading = true;
    try {
      let res = await load(first ? undefined : next);
      let items = filter ? filterItems(res.items) : res.items;
      // Filters can empty a page; pull a couple more before giving up.
      for (let tries = 0; !items.length && res.next && tries < 2; tries++) {
        res = await load(res.next);
        items = filter ? filterItems(res.items) : res.items;
      }
      next = res.next;
      if (!next) done = true;
      if (first) list.innerHTML = '';
      const rowCtx = { ...ctx, list: all };
      for (const it of items) {
        all.push(it);
        list.appendChild(card(it, rowCtx));
      }
      // When the first row of a screen fills in, move initial focus onto its first card.
      const a = document.activeElement;
      if (first && items.length && section.parentElement?.querySelector('.row') === section && !section.closest('[hidden]') && (!a || a === document.body || (a.classList.contains('see-all') && section.contains(a)))) {
        focusEl(list.firstElementChild, { instant: true });
      }
      if (first && !items.length) {
        if (hideEmpty) section.remove();
        else list.innerHTML = `<div class="row-empty">${esc(emptyText)}</div>`;
      }
    } catch (e) {
      if (first) {
        list.innerHTML = '';
        list.appendChild(errorCard(e, () => {
          list.innerHTML = skeletons(6);
          fetchPage(true);
        }));
      }
      done = !first;
    } finally {
      loading = false;
    }
  }

  const start = () => {
    if (started) return;
    started = true;
    fetchPage(true);
  };
  if (eager) start();
  else {
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          start();
        }
      },
      { rootMargin: '400px 0px' },
    );
    io.observe(section);
  }
  list.addEventListener('focusin', (e) => {
    const cards = list.children;
    const idx = Array.prototype.indexOf.call(cards, e.target);
    if (idx >= cards.length - 5 && next && !done) fetchPage(false);
  });
  section.reload = () => {
    all.length = 0;
    done = false;
    next = undefined;
    list.innerHTML = skeletons(6);
    fetchPage(true);
  };
  return section;
}

/** A static row from an array. */
export function staticRow(title, items, opts = {}) {
  return row({ title, load: async () => ({ items, next: null }), eager: true, ...opts });
}

function errorCard(e, retry) {
  const n = el(`<div class="card card-error">
    <p>${esc(e.message || String(e))}</p>
    <div class="actions"><button class="btn focusable">Try again</button>
    ${/Settings|key|instance/i.test(e.message || '') ? '<button class="btn ghost focusable" data-settings>Open Settings</button>' : ''}</div></div>`);
  n.querySelector('.btn').addEventListener('click', retry);
  n.querySelector('[data-settings]')?.addEventListener('click', () => go('#/settings'));
  return n;
}

// ---------- Infinite grids ----------
export function grid({ load, ctx = {}, filter = true, empty, onItems, layout }) {
  const wrap = el(`<div class="grid-wrap"><div class="grid${layout === 'channels' ? ' grid-channels' : ''}" role="list"></div><div class="grid-sentinel"></div></div>`);
  const g = wrap.firstElementChild;
  const sentinel = wrap.lastElementChild;
  g.innerHTML = skeletons(12, layout === 'channels' ? 'card-channel' : 'card-video');
  let next;
  let loading = false;
  let done = false;
  let first = true;
  const all = [];

  async function fetchPage() {
    if (loading || done) return;
    loading = true;
    try {
      let res = await load(first ? undefined : next);
      let items = filter ? filterItems(res.items) : res.items;
      for (let tries = 0; !items.length && res.next && tries < 3; tries++) {
        res = await load(res.next);
        items = filter ? filterItems(res.items) : res.items;
      }
      next = res.next;
      done = !next;
      if (first) g.innerHTML = '';
      const hadFocus = g.contains(document.activeElement);
      const gridCtx = { ...ctx, list: all };
      for (const it of items) {
        all.push(it);
        g.appendChild(card(it, gridCtx));
      }
      onItems?.(all);
      if (first && !all.length) {
        g.innerHTML = '';
        wrap.replaceChildren(emptyState(empty || { title: 'Nothing to show', text: 'There is nothing here yet.' }));
      }
      if (first && !hadFocus && wrap.isConnected && (document.activeElement === document.body || !document.activeElement)) focusFirst(wrap);
      first = false;
    } catch (e) {
      if (first) {
        g.innerHTML = '';
        g.appendChild(errorCard(e, () => {
          g.innerHTML = skeletons(12);
          fetchPage();
        }));
        first = true;
      }
      done = !first;
    } finally {
      loading = false;
    }
  }

  const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && fetchPage(), { rootMargin: '900px 0px' });
  io.observe(sentinel);
  g.addEventListener('focusin', (e) => {
    const idx = Array.prototype.indexOf.call(g.children, e.target);
    if (idx >= g.children.length - 10) fetchPage();
  });
  wrap.destroy = () => io.disconnect();
  wrap.items = all;
  fetchPage();
  return wrap;
}

export function emptyState({ title, text, action, actionLabel, icon: ic = 'library' }) {
  const n = el(`<div class="state">${icon(ic, 'state-ic')}<h2>${esc(title)}</h2>${text ? `<p>${esc(text)}</p>` : ''}
    ${action ? `<button class="btn focusable" data-autofocus>${esc(actionLabel)}</button>` : ''}</div>`);
  if (action) n.querySelector('button').addEventListener('click', action);
  return n;
}

// ---------- Toasts ----------
export function toast(msg, { timeout = 3000, action, actionLabel } = {}) {
  const host = document.getElementById('toasts');
  const t = el(`<div class="toast" role="status"><span>${esc(msg)}</span>${action ? `<button class="link">${esc(actionLabel)}</button>` : ''}</div>`);
  if (action) t.querySelector('button').addEventListener('click', () => (action(), t.remove()));
  host.appendChild(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 300);
  }, timeout);
}

// ---------- Overlays (menus, dialogs) ----------
function overlay(node, { onClose, side = 'right' } = {}) {
  const prev = document.activeElement;
  const wrap = el(`<div class="overlay scope ${side}" role="dialog" aria-modal="true"></div>`);
  wrap.appendChild(node);
  document.body.appendChild(wrap);
  requestAnimationFrame(() => wrap.classList.add('open'));
  let closed = false;
  const close = (value) => {
    if (closed) return;
    closed = true;
    removeKeys();
    wrap.classList.remove('open');
    setTimeout(() => wrap.remove(), 180);
    if (prev && prev.isConnected) focusEl(prev, { instant: true });
    onClose?.(value);
  };
  const removeKeys = pushKeyHandler((action) => {
    if (action === 'back') {
      close(null);
      return true;
    }
    return false;
  });
  wrap.addEventListener('click', (e) => e.target === wrap && close(null));
  return { wrap, close };
}

/**
 * Side menu. items: [{ label, sub, icon, checked, disabled, action, keepOpen }]
 * Resolves with the chosen item, or null.
 */
export function showMenu({ title, items, subtitle }) {
  return new Promise((resolve) => {
    const panel = el(`<div class="menu"><header><h3>${esc(title || '')}</h3>${subtitle ? `<p>${esc(subtitle)}</p>` : ''}</header><div class="menu-items" role="menu"></div></div>`);
    const listEl = panel.querySelector('.menu-items');
    const { close } = overlay(panel, { onClose: resolve });
    let focusTarget = null;
    items.forEach((it) => {
      if (it.divider) {
        listEl.appendChild(el(`<div class="menu-divider">${esc(it.label || '')}</div>`));
        return;
      }
      const b = el(`<button class="menu-item focusable${it.checked ? ' checked' : ''}" role="menuitem" ${it.disabled ? 'disabled' : ''}>
        <span class="mi-ic">${it.checked ? icon('check') : it.icon ? icon(it.icon) : ''}</span>
        <span class="mi-text"><span>${esc(it.label)}</span>${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</span></button>`);
      b.addEventListener('click', async () => {
        if (it.keepOpen) {
          await it.action?.(it, b);
          return;
        }
        close(it);
        it.action?.(it);
      });
      listEl.appendChild(b);
      if (it.checked && !focusTarget) focusTarget = b;
    });
    requestAnimationFrame(() => (focusTarget ? focusEl(focusTarget, { instant: true }) : focusFirst(panel)));
  });
}

export function showPrompt({ title, label, value = '', placeholder = '', confirm = 'Save', hint = '', type = 'text' }) {
  return new Promise((resolve) => {
    const id = 'p' + Math.random().toString(36).slice(2);
    const panel = el(`<form class="dialog"><h3>${esc(title)}</h3>
      <label for="${id}">${esc(label)}</label>
      <input id="${id}" class="input focusable" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off" spellcheck="false">
      ${hint ? `<p class="hint">${esc(hint)}</p>` : ''}
      <div class="actions"><button type="submit" class="btn focusable">${esc(confirm)}</button><button type="button" class="btn ghost focusable" data-cancel>Cancel</button></div></form>`);
    const { close } = overlay(panel, { side: 'center', onClose: resolve });
    const input = panel.querySelector('input');
    panel.addEventListener('submit', (e) => {
      e.preventDefault();
      close(input.value.trim());
    });
    panel.querySelector('[data-cancel]').addEventListener('click', () => close(null));
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
  });
}

export function showConfirm({ title, text, confirm = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const panel = el(`<div class="dialog"><h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}
      <div class="actions"><button class="btn focusable ${danger ? 'danger' : ''}">${esc(confirm)}</button><button class="btn ghost focusable" data-cancel data-autofocus>Cancel</button></div></div>`);
    const { close } = overlay(panel, { side: 'center', onClose: (v) => resolve(!!v) });
    panel.querySelector('.btn').addEventListener('click', () => close(true));
    panel.querySelector('[data-cancel]').addEventListener('click', () => close(false));
    requestAnimationFrame(() => focusFirst(panel));
  });
}

/** Free-form panel (description, comments...). Returns { panel, close }. */
export function showPanel(title, bodyNode, { wide = false } = {}) {
  const panel = el(`<div class="menu panel${wide ? ' wide' : ''}"><header><h3>${esc(title)}</h3></header><div class="panel-body"></div></div>`);
  panel.querySelector('.panel-body').appendChild(bodyNode);
  const o = overlay(panel);
  requestAnimationFrame(() => focusFirst(panel));
  return { panel, close: o.close };
}

/** Comments for a video in a side panel, with sort and paging. */
export function openComments(videoId) {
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
      const res = await api().comments(videoId, sort, next);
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
  const panel = showPanel('Comments', body, { wide: true });
  load(true);
  return panel;
}

// "Like" is local: it adds to a "Liked videos" playlist.
const likedList = () => playlists.all().find((p) => p.name === 'Liked videos');
export function isLikedVideo(id) {
  return !!likedList()?.videos.some((v) => v.id === id);
}
export function toggleLikedVideo(video) {
  const p = likedList() || playlists.create('Liked videos');
  const on = playlists.toggle(p.id, video);
  toast(on ? 'Added to Liked videos' : 'Removed from Liked videos');
  return on;
}

// ---------- Item actions (long-press menu) ----------
export async function addToPlaylistMenu(video) {
  const lists = playlists.all();
  const choice = await showMenu({
    title: 'Add to playlist',
    subtitle: video.title,
    items: [
      ...lists.map((p) => ({ label: p.name, sub: `${p.videos.length} videos`, checked: p.videos.some((v) => v.id === video.id), id: p.id })),
      { label: 'New playlist…', icon: 'add', id: '__new' },
    ],
  });
  if (!choice) return;
  let id = choice.id;
  if (id === '__new') {
    const name = await showPrompt({ title: 'New playlist', label: 'Playlist name', confirm: 'Create' });
    if (!name) return;
    id = playlists.create(name).id;
  }
  const added = playlists.toggle(id, video);
  toast(added ? `Added to ${playlists.get(id).name}` : `Removed from ${playlists.get(id).name}`);
}

export async function shareItem(item) {
  const url = item.type === 'channel' ? `https://www.youtube.com/channel/${item.id}` : item.type === 'playlist' ? `https://www.youtube.com/playlist?list=${item.id}` : `https://youtu.be/${item.id}`;
  if (navigator.share) {
    try {
      await navigator.share({ title: item.title, url });
      return;
    } catch {}
  }
  try {
    await navigator.clipboard.writeText(url);
    toast('Link copied');
  } catch {
    showPrompt({ title: 'Share', label: 'Link', value: url, confirm: 'Done' });
  }
}

export async function itemMenu(item, ctx = {}) {
  const items = [];
  if (item.type === 'video') {
    const inLater = playlists.has(WATCH_LATER, item.id);
    const h = history.get(item.id);
    items.push(
      { label: 'Play', icon: 'play', action: () => openItem(item, ctx) },
      ...(h?.position > 5 ? [{ label: 'Play from start', icon: 'history', action: () => openItem(item, { ...ctx, t: 0 }) }] : []),
      { label: inLater ? 'Remove from Watch later' : 'Watch later', icon: 'later', action: () => toast(playlists.toggle(WATCH_LATER, item) ? 'Added to Watch later' : 'Removed from Watch later') },
      { label: 'Add to playlist…', icon: 'playlistAdd', action: () => addToPlaylistMenu(item) },
    );
    if (item.channelId) {
      const ch = { id: item.channelId, title: item.channelTitle };
      items.push(
        { label: 'Open channel', icon: 'account', action: () => go(`#/channel/${encodeURIComponent(item.channelId)}`) },
        { label: subs.has(item.channelId) ? 'Unsubscribe' : 'Subscribe', icon: 'bell', action: () => toast(subs.toggle(ch) ? `Subscribed to ${ch.title}` : `Unsubscribed from ${ch.title}`) },
      );
    }
    items.push(
      h && (h.position || 0) >= (h.duration || 1) * 0.9
        ? { label: 'Mark as unwatched', icon: 'history', action: () => (history.remove(item.id), toast('Marked as unwatched')) }
        : { label: 'Mark as watched', icon: 'check', action: () => (history.markWatched(item), toast('Marked as watched')) },
    );
    if (h) items.push({ label: 'Remove from history', icon: 'delete', action: () => (history.remove(item.id), ctx.onRemoved?.(item), toast('Removed from history')) });
    if (ctx.localPlaylist) {
      items.push(
        { label: 'Move up', icon: 'up', action: () => (playlists.move(ctx.localPlaylist, item.id, -1), ctx.onChanged?.()) },
        { label: 'Move down', icon: 'down', action: () => (playlists.move(ctx.localPlaylist, item.id, 1), ctx.onChanged?.()) },
        { label: 'Remove from this playlist', icon: 'delete', action: () => (playlists.remove(ctx.localPlaylist, item.id), ctx.onChanged?.(), toast('Removed')) },
      );
    }
    if (item.channelId) items.push({ label: 'Hide this channel', icon: 'block', action: () => blockChannel({ id: item.channelId, title: item.channelTitle }) });
    items.push(
      { label: 'Share', icon: 'share', action: () => shareItem(item) },
      { label: 'Open on YouTube', icon: 'open', action: () => window.open(`https://www.youtube.com/watch?v=${item.id}`, '_blank', 'noopener') },
    );
  } else if (item.type === 'channel') {
    items.push(
      { label: 'Open channel', icon: 'account', action: () => openItem(item) },
      { label: subs.has(item.id) ? 'Unsubscribe' : 'Subscribe', icon: 'bell', action: () => (toast(subs.toggle(item) ? `Subscribed to ${item.title}` : `Unsubscribed from ${item.title}`), ctx.onChanged?.()) },
      { label: 'Hide this channel', icon: 'block', action: () => blockChannel(item) },
      { label: 'Share', icon: 'share', action: () => shareItem(item) },
    );
  } else if (item.type === 'playlist') {
    items.push({ label: 'Open playlist', icon: 'playlist', action: () => openItem(item) });
    if (!item.local) items.push({ label: saved.has(item.id) ? 'Remove from library' : 'Save to library', icon: 'library', action: () => (toast(saved.toggle(item) ? 'Saved to library' : 'Removed from library'), ctx.onChanged?.()) });
    if (item.local && item.id !== WATCH_LATER) {
      items.push(
        { label: 'Rename', icon: 'edit', action: async () => {
          const name = await showPrompt({ title: 'Rename playlist', label: 'Playlist name', value: item.title });
          if (name) (playlists.rename(item.id, name), ctx.onChanged?.());
        } },
        { label: 'Delete playlist', icon: 'delete', action: async () => {
          if (await showConfirm({ title: `Delete “${item.title}”?`, text: 'The videos stay available; only this list is removed.', confirm: 'Delete', danger: true })) (playlists.delete(item.id), ctx.onChanged?.());
        } },
      );
    }
    if (!item.local) items.push({ label: 'Share', icon: 'share', action: () => shareItem(item) });
  }
  await showMenu({ title: item.title, items });
}

async function blockChannel(ch) {
  if (await showConfirm({ title: `Hide ${ch.title || 'this channel'}?`, text: 'Its videos will no longer appear anywhere. You can undo this in Settings › Filters.', confirm: 'Hide channel' })) {
    blocked.add(ch);
    toast(`${ch.title || 'Channel'} hidden`);
  }
}
