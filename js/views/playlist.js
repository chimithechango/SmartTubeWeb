// Playlist page for YouTube playlists (#/playlist/ID) and local ones (#/playlist/local/ID).

import { el, esc, fmtTime } from '../util.js';
import { api } from '../api/index.js';
import { grid, emptyState, toast, openItem, setQueue, itemMenu, shareItem } from '../ui.js';
import { playlists, saved, hasBackend } from '../store.js';
import { go } from '../router.js';
import { icon } from '../icons.js';
import { focusEl } from '../nav.js';

function shuffle(a) {
  a = a.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export default async function playlistView({ root, params }) {
  const local = params[0] === 'local';
  const id = local ? params[1] : params[0];
  let info;
  let load;
  if (local) {
    const p = playlists.get(id);
    if (!p) {
      root.appendChild(emptyState({ title: 'This playlist no longer exists', action: () => go('#/library'), actionLabel: 'Go to Library', icon: 'playlist' }));
      return;
    }
    const total = p.videos.reduce((s, v) => s + (v.duration || 0), 0);
    info = { type: 'playlist', local: true, id, title: p.name, count: p.videos.length, meta: `${p.videos.length} videos${total ? ' · ' + fmtTime(total) : ''}` };
    load = async () => ({ items: playlists.get(id)?.videos || [], next: null });
  } else {
    if (!hasBackend()) {
      root.appendChild(emptyState({ title: 'Add a video source to open playlists', action: () => go('#/settings/source'), actionLabel: 'Set up a video source', icon: 'playlist' }));
      return;
    }
    try {
      info = await api().playlist(id);
    } catch (e) {
      root.appendChild(emptyState({ title: 'Could not open this playlist', text: e.message, icon: 'playlist' }));
      return;
    }
    info.meta = [info.channelTitle, info.count != null ? `${info.count} videos` : ''].filter(Boolean).join(' · ');
    load = (next) => api().playlistItems(id, next);
  }
  const listId = local ? 'local:' + id : id;
  const head = el(`<header class="page-head playlist-head">${icon(local && id === 'watchlater' ? 'later' : 'playlist')}
    <div><h1>${esc(info.title)}</h1><p class="sub">${esc(info.meta)}</p></div>
    <div class="actions">
      <button class="btn focusable" data-play data-autofocus>${icon('play')}<span>Play all</span></button>
      <button class="btn ghost focusable" data-shuffle>${icon('repeatList')}<span>Shuffle</span></button>
      ${local ? '' : `<button class="btn ghost focusable" data-save></button>`}
      <button class="icon-btn focusable" data-more title="More" aria-label="More actions">${icon('more')}</button>
    </div></header>`);
  root.appendChild(head);

  let gridEl;
  const ctx = {
    listId,
    listTitle: info.title,
    localPlaylist: local ? id : null,
    onChanged: () => go(location.hash, {}),
  };
  const startPlay = (shuffled) => {
    const items = gridEl?.items || [];
    if (!items.length) return toast('This playlist is empty');
    const list = shuffled ? shuffle(items) : items;
    setQueue(list, 0, info.title, shuffled ? null : listId);
    openItem(list[0], { listId: shuffled ? undefined : listId });
  };
  head.querySelector('[data-play]').addEventListener('click', () => startPlay(false));
  head.querySelector('[data-shuffle]').addEventListener('click', () => startPlay(true));
  head.querySelector('[data-more]').addEventListener('click', () => (local ? itemMenu(info, ctx) : shareItem(info)));
  const saveBtn = head.querySelector('[data-save]');
  if (saveBtn) {
    const paint = () => (saveBtn.innerHTML = `${icon(saved.has(id) ? 'check' : 'library')}<span>${saved.has(id) ? 'Saved' : 'Save'}</span>`);
    paint();
    saveBtn.addEventListener('click', () => {
      toast(saved.toggle(info) ? 'Saved to library' : 'Removed from library');
      paint();
    });
  }
  gridEl = grid({
    load,
    ctx,
    filter: !local,
    empty: { title: 'This playlist is empty', text: local ? 'Add videos with the long-press menu on any video.' : '', icon: 'playlist' },
  });
  root.appendChild(gridEl);
  requestAnimationFrame(() => focusEl(head.querySelector('[data-play]'), { instant: true }));
  return { destroy: () => gridEl.destroy() };
}
