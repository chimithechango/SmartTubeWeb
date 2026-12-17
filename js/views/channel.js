// Channel page: header with subscribe, then tabs (Videos, Shorts, Live, Playlists, Popular, Search, About).

import { el, esc, fmtCount, linkify } from '../util.js';
import { api } from '../api/index.js';
import { grid, emptyState, toast, showPrompt, shareItem, openShort } from '../ui.js';
import { subs, blocked, hasBackend } from '../store.js';
import { go } from '../router.js';
import { icon } from '../icons.js';
import { focusEl } from '../nav.js';

const TABS = { videos: 'Videos', shorts: 'Shorts', live: 'Live', playlists: 'Playlists', popular: 'Popular', search: 'Search', about: 'About' };

export default async function channelView({ root, params, query }) {
  const id = params[0];
  if (!hasBackend()) {
    root.appendChild(emptyState({ title: 'Add a video source to open channels', action: () => go('#/settings/source'), actionLabel: 'Set up a video source', icon: 'channels' }));
    return;
  }
  root.innerHTML = '<div class="loading-page"><div class="spinner"></div></div>';
  let ch;
  try {
    ch = await api().channel(id);
  } catch (e) {
    root.innerHTML = '';
    root.appendChild(emptyState({ title: 'Could not open this channel', text: e.message, action: () => go(location.hash, {}), actionLabel: 'Try again', icon: 'channels' }));
    return;
  }
  root.innerHTML = '';
  const head = el(`<header class="channel-head">
    ${ch.banner ? `<div class="banner" style="background-image:url('${esc(ch.banner)}')"></div>` : ''}
    <div class="channel-info">
      <div class="avatar big">${ch.thumb ? `<img alt="" src="${esc(ch.thumb)}">` : ''}</div>
      <div><h1>${esc(ch.title)}</h1><p class="sub">${[ch.handle, ch.subs != null ? fmtCount(ch.subs) + ' subscribers' : '', ch.videoCount != null ? fmtCount(ch.videoCount) + ' videos' : ''].filter(Boolean).map(esc).join(' · ')}</p></div>
      <div class="actions">
        <button class="btn focusable" data-sub data-autofocus></button>
        <button class="icon-btn focusable" data-share title="Share" aria-label="Share">${icon('share')}</button>
        <button class="icon-btn focusable" data-block title="Hide channel" aria-label="Hide channel">${icon('block')}</button>
      </div>
    </div>
    <nav class="tabs" role="tablist"></nav>
  </header>`);
  root.appendChild(head);
  const subBtn = head.querySelector('[data-sub]');
  const paintSub = () => {
    const on = subs.has(ch.id);
    subBtn.classList.toggle('ghost', on);
    subBtn.innerHTML = `${icon(on ? 'check' : 'bell')}<span>${on ? 'Subscribed' : 'Subscribe'}</span>`;
  };
  paintSub();
  subBtn.addEventListener('click', () => {
    toast(subs.toggle(ch) ? `Subscribed to ${ch.title}` : `Unsubscribed from ${ch.title}`);
    paintSub();
  });
  head.querySelector('[data-share]').addEventListener('click', () => shareItem(ch));
  head.querySelector('[data-block]').addEventListener('click', () => {
    if (blocked.has(ch.id)) {
      blocked.remove(ch.id);
      toast('Channel is visible again');
    } else {
      blocked.add(ch);
      toast(`${ch.title} is now hidden from feeds and search`);
    }
  });

  const body = el('<div class="channel-body"></div>');
  root.appendChild(body);
  const tabs = head.querySelector('.tabs');
  let current = null;
  let g = null;

  async function show(tab) {
    current = tab;
    tabs.querySelectorAll('.tab').forEach((t) => t.setAttribute('aria-selected', t.dataset.tab === tab));
    g?.destroy?.();
    body.innerHTML = '';
    if (tab === 'about') {
      body.appendChild(el(`<div class="about prose">${ch.description ? linkify(ch.description) : '<p>No description.</p>'}</div>`));
      return;
    }
    let target = ch;
    if (tab === 'search') {
      const text = await showPrompt({ title: `Search ${ch.title}`, label: 'Search this channel', confirm: 'Search' });
      if (!text) return show('videos');
      target = { ...ch, query: text };
    }
    g = grid({
      load: (next) => api().channelTab(target, tab, next),
      layout: tab === 'playlists' ? 'playlists' : undefined,
      ctx: { hideChannel: true, ...(tab === 'shorts' ? { onOpen: openShort, listTitle: `${ch.title} · Shorts` } : {}) },
      filter: tab !== 'shorts',
      empty: { title: `No ${TABS[tab].toLowerCase()} here`, icon: 'channels' },
    });
    body.appendChild(g);
  }

  for (const [k, label] of Object.entries(TABS)) {
    const t = el(`<button class="tab focusable" role="tab" data-tab="${k}">${esc(label)}</button>`);
    t.addEventListener('click', () => {
      if (current !== k || k === 'search') show(k);
    });
    tabs.appendChild(t);
  }
  show(TABS[query.tab] ? query.tab : 'videos');
  requestAnimationFrame(() => focusEl(subBtn, { instant: true }));
  return { destroy: () => g?.destroy?.() };
}
