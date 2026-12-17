// Library (#/library) and watch history (#/history). All local data.

import { el } from '../util.js';
import { staticRow, grid, emptyState, toast, showPrompt, showConfirm } from '../ui.js';
import { history, playlists, saved, subs, getSettings, setSetting, WATCH_LATER } from '../store.js';
import { go } from '../router.js';
import { icon } from '../icons.js';
import { pageHeader, continueItems } from './home.js';

function localPlaylistItems() {
  return playlists.all().map((p) => ({ type: 'playlist', local: true, id: p.id, title: p.name, count: p.videos.length, thumb: p.videos[0]?.thumb || '' }));
}

function libraryView(root) {
  root.appendChild(pageHeader('Library', 'library', `<button class="btn ghost focusable" data-new>${icon('add')}<span>New playlist</span></button>`));
  root.querySelector('[data-new]').addEventListener('click', async () => {
    const name = await showPrompt({ title: 'New playlist', label: 'Playlist name', confirm: 'Create' });
    if (!name) return;
    const p = playlists.create(name);
    go(`#/playlist/local/${p.id}`);
  });
  const refresh = () => go('#/library', { replace: true });
  let any = false;
  const add = (r) => {
    if (r) {
      root.appendChild(r);
      any = true;
    }
  };
  const cont = continueItems();
  if (cont.length) add(staticRow('Continue watching', cont, { filter: false }));
  const h = history.all().slice(0, 40);
  if (h.length) add(staticRow('History', h, { filter: false, more: () => go('#/history'), ctx: { onRemoved: refresh } }));
  const later = playlists.get(WATCH_LATER)?.videos || [];
  if (later.length) add(staticRow('Watch later', later, { filter: false, more: () => go(`#/playlist/local/${WATCH_LATER}`), ctx: { listId: 'local:' + WATCH_LATER, listTitle: 'Watch later', localPlaylist: WATCH_LATER, onChanged: refresh } }));
  add(staticRow('Your playlists', localPlaylistItems(), { filter: false, ctx: { onChanged: refresh } }));
  const sv = saved.all();
  if (sv.length) add(staticRow('Saved playlists', sv, { filter: false, ctx: { onChanged: refresh } }));
  const ch = subs.all().map((c) => ({ type: 'channel', ...c }));
  if (ch.length) add(staticRow('Channels', ch, { filter: false, kind: 'channels', more: () => go('#/channels'), ctx: { onChanged: refresh } }));
  if (!any) root.appendChild(emptyState({ title: 'Your library is empty', text: 'Videos you watch, save or add to playlists show up here.', icon: 'library' }));
}

function historyView(root) {
  const paused = getSettings().ui.pauseHistory;
  root.appendChild(
    pageHeader(
      'History',
      'history',
      `<div class="actions"><button class="btn ghost focusable" data-pause>${icon(paused ? 'play' : 'pause')}<span>${paused ? 'Resume history' : 'Pause history'}</span></button>
       <button class="btn ghost focusable" data-clear>${icon('delete')}<span>Clear history</span></button></div>`,
    ),
  );
  if (paused) root.appendChild(el('<p class="notice">History is paused. New videos you watch are not being saved.</p>'));
  root.querySelector('[data-pause]').addEventListener('click', () => {
    setSetting('ui.pauseHistory', !paused);
    toast(paused ? 'History resumed' : 'History paused');
    go('#/history', { replace: true });
  });
  root.querySelector('[data-clear]').addEventListener('click', async () => {
    if (await showConfirm({ title: 'Clear watch history?', text: 'This also removes resume positions. It cannot be undone.', confirm: 'Clear history', danger: true })) {
      history.clear();
      go('#/history', { replace: true });
    }
  });
  const all = history.all();
  const PAGE = 60;
  const g = grid({
    load: async (next = 0) => ({ items: all.slice(next, next + PAGE), next: next + PAGE < all.length ? next + PAGE : null }),
    filter: false,
    ctx: { onRemoved: () => go('#/history', { replace: true }) },
    empty: { title: 'No watch history', text: paused ? 'History is paused.' : 'Videos you watch will appear here.', icon: 'history' },
  });
  root.appendChild(g);
  return { destroy: () => g.destroy() };
}

export default function view({ root, params }) {
  if (params[0] === 'history') return historyView(root);
  return libraryView(root);
}
