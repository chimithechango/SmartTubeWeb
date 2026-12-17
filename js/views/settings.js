// Settings, grouped like SmartTube: source, account, player, SponsorBlock, community, interface, filters, data, about.

import { el, esc, downloadFile, pickFile } from '../util.js';
import { showMenu, showPrompt, showConfirm, toast } from '../ui.js';
import { go } from '../router.js';
import { icon } from '../icons.js';
import { focusEl, focusFirst } from '../nav.js';
import {
  getSettings, setSetting, resetSettings, subs, history as watchHistory, searches, blocked, playlists, saved,
  exportAll, importAll, clearAll, SB_CATEGORIES, PLAYER_BUTTONS, HOME_SECTIONS,
} from '../store.js';
import { api } from '../api/index.js';
import { youtube } from '../api/youtube.js';
import { listInstances } from '../api/invidious.js';
import { resetNativeFailures } from '../player/native.js';
import { innertube } from '../api/innertube.js';
import { googleSignIn } from '../api/extras.js';
import { clearCache } from '../api/cache.js';
import { applyTheme } from '../theme.js';

export const VERSION = '1.0.0';

const SECTIONS = {
  source: { title: 'Video source', icon: 'live' },
  account: { title: 'Google account', icon: 'account' },
  player: { title: 'Player', icon: 'play' },
  buttons: { title: 'Player buttons', icon: 'more' },
  sponsorblock: { title: 'SponsorBlock', icon: 'shield' },
  community: { title: 'DeArrow & dislikes', icon: 'like' },
  ui: { title: 'Interface', icon: 'entertainment' },
  home: { title: 'Home screen', icon: 'home' },
  filters: { title: 'Filters & blocked', icon: 'block' },
  data: { title: 'Backup & import', icon: 'upload' },
  about: { title: 'About', icon: 'info' },
};

const REGIONS = { US: 'United States', GB: 'United Kingdom', CA: 'Canada', AU: 'Australia', IN: 'India', DE: 'Germany', FR: 'France', ES: 'Spain', IT: 'Italy', NL: 'Netherlands', SE: 'Sweden', PL: 'Poland', RU: 'Russia', UA: 'Ukraine', TR: 'Turkey', BR: 'Brazil', MX: 'Mexico', AR: 'Argentina', JP: 'Japan', KR: 'South Korea', ID: 'Indonesia', PH: 'Philippines', VN: 'Vietnam', TH: 'Thailand', EG: 'Egypt', SA: 'Saudi Arabia', NG: 'Nigeria', ZA: 'South Africa' };
const LANGS = { en: 'English', es: 'Español', pt: 'Português', fr: 'Français', de: 'Deutsch', it: 'Italiano', nl: 'Nederlands', pl: 'Polski', ru: 'Русский', uk: 'Українська', tr: 'Türkçe', ar: 'العربية', hi: 'हिन्दी', ja: '日本語', ko: '한국어', zh: '中文', id: 'Bahasa Indonesia', vi: 'Tiếng Việt', th: 'ไทย', sv: 'Svenska' };
const SPEEDS = [0.25, 0.5, 0.75, 1, 1.1, 1.15, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
const QUALITIES = { auto: 'Auto', 4320: '8K (4320p)', 2160: '4K (2160p)', 1440: '1440p', 1080: '1080p', 720: '720p', 480: '480p', 360: '360p', 240: '240p', 144: '144p' };

const get = (path) => path.split('.').reduce((o, k) => o?.[k], getSettings());

// ---------- Row builders ----------
function rowBtn(label, value, sub, extra = '') {
  return el(`<button class="setting focusable" ${extra}><span class="s-text"><span class="s-label">${esc(label)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</span><span class="s-value">${value}</span></button>`);
}

function toggle(label, path, sub, onChange) {
  const on = !!get(path);
  const b = rowBtn(label, `<span class="switch${on ? ' on' : ''}" aria-hidden="true"><i></i></span>`, sub, `role="switch" aria-checked="${on}"`);
  b.addEventListener('click', () => {
    setSetting(path, !get(path));
    onChange?.(!on);
    refresh();
  });
  return b;
}

function choice(label, path, options, sub, onChange) {
  const cur = get(path);
  const b = rowBtn(label, esc(options[cur] ?? String(cur)), sub);
  b.addEventListener('click', async () => {
    const c = await showMenu({ title: label, items: Object.entries(options).map(([v, l]) => ({ label: l, v, checked: String(v) === String(cur) })) });
    if (!c) return;
    const val = typeof cur === 'number' ? Number(c.v) : c.v;
    setSetting(path, val);
    onChange?.(val);
    refresh();
  });
  return b;
}

function text(label, path, { sub, placeholder, secret, hint, onChange } = {}) {
  const cur = get(path) || '';
  const shown = cur ? (secret ? '•'.repeat(6) + cur.slice(-4) : esc(cur)) : '<em>Not set</em>';
  const b = rowBtn(label, shown, sub);
  b.addEventListener('click', async () => {
    const v = await showPrompt({ title: label, label, value: cur, placeholder, hint });
    if (v === null) return;
    setSetting(path, v);
    onChange?.(v);
    refresh();
  });
  return b;
}

function action(label, sub, fn, { danger = false, ic } = {}) {
  const b = rowBtn(label, ic ? icon(ic) : '', sub, danger ? 'data-danger' : '');
  b.addEventListener('click', fn);
  return b;
}

function note(html) {
  return el(`<div class="setting-note">${html}</div>`);
}

function heading(t) {
  return el(`<h3 class="setting-head">${esc(t)}</h3>`);
}

// ---------- Imports ----------
async function importSubscriptionsFile() {
  const f = await pickFile('.csv,.json,.opml,.xml,text/csv,application/json');
  if (!f) return;
  const txt = await f.text();
  let found = [];
  try {
    if (/^\s*[{[]/.test(txt)) {
      const j = JSON.parse(txt);
      if (j.app === 'smarttube-web') {
        if (await showConfirm({ title: 'Restore this backup?', text: 'Settings, history, playlists and subscriptions will be replaced by the backup.', confirm: 'Restore' })) {
          importAll(j);
          applyTheme();
          toast('Backup restored');
          refresh();
        }
        return;
      }
      // NewPipe / FreeTube-style export
      for (const s of j.subscriptions || []) {
        const m = /channel\/(UC[\w-]{22})/.exec(s.url || '');
        if (m) found.push({ id: m[1], title: s.name });
      }
    } else if (/<opml|<outline/i.test(txt)) {
      const doc = new DOMParser().parseFromString(txt, 'text/xml');
      for (const o of doc.querySelectorAll('outline[xmlUrl]')) {
        const m = /channel_id=(UC[\w-]{22})/.exec(o.getAttribute('xmlUrl'));
        if (m) found.push({ id: m[1], title: o.getAttribute('title') || o.getAttribute('text') });
      }
    } else {
      // Google Takeout subscriptions.csv: Channel Id,Channel Url,Channel Title
      for (const line of txt.split(/\r?\n/).slice(1)) {
        const m = /^(UC[\w-]{22}),[^,]*,(.*)$/.exec(line.trim());
        if (m) found.push({ id: m[1], title: m[2].replace(/^"|"$/g, '') });
      }
    }
  } catch (e) {
    toast('This file could not be read. Use a Google Takeout CSV, NewPipe JSON, OPML or a SmartTube Web backup.', { timeout: 5000 });
    return;
  }
  if (!found.length) return toast('No channels were found in this file.', { timeout: 4000 });
  const before = subs.all().length;
  const total = subs.addMany(found);
  toast(`Imported ${total - before} new channels (${total} total)`);
  refresh();
}

async function importGoogle() {
  try {
    const token = await googleSignIn();
    toast('Importing from your Google account…', { timeout: 2500 });
    const [channels, liked, pls] = await Promise.all([youtube.mySubscriptions(token), youtube.myLiked(token).catch(() => []), youtube.myPlaylists(token).catch(() => [])]);
    const before = subs.all().length;
    const total = subs.addMany(channels);
    if (liked.length) {
      let p = playlists.all().find((x) => x.name === 'Liked videos');
      if (!p) p = playlists.create('Liked videos');
      playlists.addMany(p.id, liked);
    }
    for (const pl of pls) if (!saved.has(pl.id)) saved.toggle(pl);
    toast(`Imported ${total - before} channels, ${liked.length} liked videos and ${pls.length} playlists`, { timeout: 5000 });
    refresh();
  } catch (e) {
    toast(e.message || 'Google sign-in did not finish.', { timeout: 5000 });
  }
}

async function testSource() {
  try {
    if (getSettings().backend === 'innertube') await innertube.ping();
    const res = await api().search('music', { type: 'video' });
    if (!res.items.length) return toast('Connected, but the test search returned nothing.');
    // Search working doesn't mean videos load: many servers turn that off separately.
    await api().video(res.items.find((v) => v.type === 'video')?.id || 'dQw4w9WgXcQ');
    toast(`Connected to ${api().name}. Search and videos work.`);
  } catch (e) {
    toast(e.message, { timeout: 6000 });
  }
}

async function copyRelayCode() {
  try {
    const code = await (await fetch('worker/worker.js')).text();
    await navigator.clipboard.writeText(code);
    toast('Relay code copied. Paste it into the Worker editor.', { timeout: 4000 });
  } catch {
    window.open('worker/worker.js', '_blank', 'noopener');
  }
}

async function pickInstance() {
  toast('Testing public Invidious servers from your network…', { timeout: 6000 });
  try {
    const all = await listInstances();
    const list = all.filter((i) => i.status !== 'down');
    if (!list.length) return toast('No public Invidious server answers this site right now. Use the relay, or host your own server.', { timeout: 6000 });
    const down = all.length - list.length;
    const c = await showMenu({
      title: 'Public Invidious servers',
      subtitle: `Tested just now from your network.${down ? ` ${down} other server${down > 1 ? 's' : ''} didn’t answer.` : ''}`,
      items: list.map((i) => ({
        label: `${i.flag || ''} ${i.name}`.trim(),
        sub: [i.status === 'ok' ? 'Search and videos work' : 'Search works; videos play in YouTube’s player', i.ms != null ? `${i.ms} ms` : '', i.region].filter(Boolean).join(' · '),
        url: i.url,
      })),
    });
    if (c) {
      setSetting('invidiousInstance', c.url);
      resetNativeFailures();
      setSetting('backend', 'invidious');
      clearCache();
      refresh();
      testSource();
    }
  } catch {
    toast('Could not test the servers. Enter a server address by hand.', { timeout: 5000 });
  }
}

// ---------- Sections ----------
function render(section, pane) {
  const s = getSettings();
  const add = (...nodes) => nodes.forEach((n) => n && pane.appendChild(n));
  switch (section) {
    case 'source':
      add(
        note(`SmartTube on Android talks to YouTube’s private API. Browsers block a web page from doing that directly, so this port reads YouTube through one of these routes. Pick one:`),
        choice('Source', 'backend', { innertube: 'Your own relay (no API key)', youtube: 'YouTube Data API (API key)', invidious: 'Invidious server' }, null, () => clearCache()),
      );
      if (s.backend === 'innertube') {
        add(
          text('Relay address', 'proxyUrl', { placeholder: 'https://smarttube-relay.you.workers.dev', sub: 'Your Cloudflare Worker. Stored only in this browser.', hint: 'The address Cloudflare shows after you deploy the Worker, ending in .workers.dev', onChange: () => clearCache() }),
          action('Copy the relay code', 'To paste into a new Cloudflare Worker', copyRelayCode, { ic: 'share' }),
          note(`<b>Set up a free relay (about 5 minutes):</b> sign in at <a class="focusable" href="https://dash.cloudflare.com/" target="_blank" rel="noopener">dash.cloudflare.com</a> (a free account is enough), open <i>Compute › Workers &amp; Pages › Create › Start with Hello World</i>, name it and <i>Deploy</i>. Then <i>Edit code</i>, replace everything with the relay code (button above), and <i>Deploy</i> again. Paste the Worker’s <i>…workers.dev</i> address here.<br>It reads YouTube the way its own site does: no key, no daily quota. Playback uses YouTube’s embedded player; live chat is not available.`),
        );
      } else if (s.backend === 'youtube') {
        add(
          text('API key', 'apiKey', { secret: true, placeholder: 'AIza…', sub: 'Stored only in this browser.', hint: 'Google Cloud Console › APIs & Services › enable “YouTube Data API v3” › Credentials › Create API key. Restrict it to this site’s address.', onChange: () => clearCache() }),
          note(`<b>Get a free key:</b> open <a class="focusable" href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noopener">console.cloud.google.com</a>, create a project, enable <i>YouTube Data API v3</i>, then <i>Credentials › Create credentials › API key</i>. The free quota is 10,000 units a day: about 100 searches, or thousands of page loads, since results are cached.`),
        );
      } else {
        add(
          text('Instance address', 'invidiousInstance', { placeholder: 'https://invidious.example.com', sub: 'The server must allow API requests from other sites (CORS).', onChange: () => (clearCache(), resetNativeFailures()) }),
          action('Find a public server', 'Tests public servers from your network and lists the ones that work', pickInstance, { ic: 'search' }),
          note('Invidious also streams the video directly, which enables the built-in player: no ads, every quality up to 4K/8K, speeds up to 4×, picture-in-picture and audio in the background.'),
        );
      }
      add(action('Test connection', 'Runs one search', testSource, { ic: 'check' }), heading('Region & language'), choice('Region', 'region', REGIONS, 'Trending and search results', () => clearCache()), choice('Language', 'lang', LANGS, 'Titles, suggestions and voice search', () => (clearCache(), applyTheme())));
      break;
    case 'account':
      add(
        note('Optional. Sign in once to copy your subscriptions, liked videos and playlists from YouTube into this app. Nothing is sent anywhere except Google, and the sign-in is read-only.'),
        text('OAuth client ID', 'oauthClientId', { placeholder: '1234…apps.googleusercontent.com', hint: 'Google Cloud Console › Credentials › Create OAuth client ID › Web application. Add this site’s address under “Authorized JavaScript origins”.' }),
        action('Import from Google account', 'Subscriptions, liked videos and playlists', importGoogle, { ic: 'download' }),
        note('No client ID? Download <i>subscriptions.csv</i> from <a class="focusable" href="https://takeout.google.com/" target="_blank" rel="noopener">Google Takeout</a> (YouTube › subscriptions) and import it under Backup & import.'),
      );
      break;
    case 'player':
      add(
        choice('Player engine', 'player.engine', { auto: 'Automatic', embed: 'YouTube embedded player', native: 'Built-in player (Invidious streams)' }, 'Automatic uses the built-in player when the source is Invidious'),
        toggle('Privacy-enhanced embed', 'player.nocookie', 'Uses youtube-nocookie.com for the embedded player'),
        choice('Default quality', 'player.quality', QUALITIES, 'The embedded player may still choose its own quality'),
        choice('Default speed', 'player.speed', Object.fromEntries(SPEEDS.map((x) => [x, x + '×']))),
        toggle('Autoplay next video', 'player.autoplay'),
        choice('Repeat mode', 'player.repeat', { off: 'Off', one: 'Repeat video', list: 'Repeat list' }),
        toggle('Show “Up next” countdown', 'player.endScreen'),
        toggle('Resume where you left off', 'player.resume'),
        choice('Seek step', 'player.seekStep', { 5: '5 seconds', 10: '10 seconds', 15: '15 seconds', 30: '30 seconds', 60: '1 minute' }),
        choice('Hide controls after', 'player.osdTimeout', { 2: '2 seconds', 4: '4 seconds', 6: '6 seconds', 10: '10 seconds', 0: 'Never' }),
        toggle('Subtitles on by default', 'player.captions'),
        choice('Subtitle language', 'player.captionsLang', LANGS),
      );
      break;
    case 'buttons': {
      add(note('Choose which buttons appear in the player controls.'));
      const on = new Set(s.player.buttons);
      for (const [k, label] of Object.entries(PLAYER_BUTTONS)) {
        const b = rowBtn(label, `<span class="switch${on.has(k) ? ' on' : ''}"><i></i></span>`, null, `role="switch" aria-checked="${on.has(k)}"`);
        b.addEventListener('click', () => {
          const next = on.has(k) ? s.player.buttons.filter((x) => x !== k) : Object.keys(PLAYER_BUTTONS).filter((x) => on.has(x) || x === k);
          setSetting('player.buttons', next);
          refresh();
        });
        add(b);
      }
      break;
    }
    case 'sponsorblock':
      add(
        toggle('Enable SponsorBlock', 'sponsorblock.enabled', 'Skips sponsor reads and other segments submitted by the community'),
        toggle('Show segments on the seek bar', 'sponsorblock.markers'),
        choice('Ignore segments shorter than', 'sponsorblock.minDuration', { 0: 'Off', 1: '1 second', 3: '3 seconds', 5: '5 seconds', 10: '10 seconds' }),
        heading('Categories'),
      );
      for (const [k, c] of Object.entries(SB_CATEGORIES)) {
        add(choice(c.label, `sponsorblock.categories.${k}`, k === 'poi_highlight' ? { notify: 'Show “Jump to highlight”', off: 'Off' } : { skip: 'Skip automatically', notify: 'Ask to skip', off: 'Off' }));
        pane.lastElementChild.querySelector('.s-label').insertAdjacentHTML('afterbegin', `<i class="dot" style="background:${c.color}"></i>`);
      }
      add(note('Segment data from <a class="focusable" href="https://sponsor.ajay.app" target="_blank" rel="noopener">sponsor.ajay.app</a>. Requests use a hashed prefix of the video ID.'));
      break;
    case 'community':
      add(
        toggle('DeArrow titles', 'dearrow.titles', 'Replace clickbait titles with community-written ones'),
        toggle('DeArrow thumbnails', 'dearrow.thumbs', 'Replace thumbnails with a frame from the video'),
        toggle('Return YouTube Dislike', 'ryd', 'Show estimated dislikes in the player'),
      );
      break;
    case 'ui':
      add(
        choice('Theme', 'ui.theme', { dark: 'Dark', oled: 'Black (OLED)', light: 'Light' }, null, applyTheme),
        choice('Interface size', 'ui.scale', { 0.75: '75%', 0.85: '85%', 1: '100%', 1.15: '115%', 1.3: '130%', 1.5: '150%' }, 'Make everything larger for a TV across the room', applyTheme),
        toggle('Animations', 'ui.animations', null, applyTheme),
        toggle('Show clock', 'ui.clock', null, applyTheme),
        choice('Screensaver', 'ui.screensaver', { 0: 'Off', 1: 'After 1 minute', 5: 'After 5 minutes', 10: 'After 10 minutes', 30: 'After 30 minutes' }, 'Dims the screen while browsing, never during playback'),
      );
      break;
    case 'home': {
      add(note('Choose the rows on the Home screen.'));
      const on = new Set(s.ui.sections);
      for (const [k, label] of Object.entries(HOME_SECTIONS)) {
        const b = rowBtn(label, `<span class="switch${on.has(k) ? ' on' : ''}"><i></i></span>`, null, `role="switch" aria-checked="${on.has(k)}"`);
        b.addEventListener('click', () => {
          const next = on.has(k) ? s.ui.sections.filter((x) => x !== k) : Object.keys(HOME_SECTIONS).filter((x) => on.has(x) || x === k);
          setSetting('ui.sections', next);
          refresh();
        });
        add(b);
      }
      break;
    }
    case 'filters': {
      add(
        toggle('Hide Shorts', 'ui.hideShorts'),
        toggle('Hide watched videos', 'ui.hideWatched'),
        toggle('Hide upcoming streams and premieres', 'ui.hideUpcoming'),
        text('Hide videos containing', 'ui.keywordFilter', { sub: 'Comma-separated words, matched in titles and channel names', placeholder: 'asmr, reaction' }),
        heading('Hidden channels'),
      );
      const list = blocked.all();
      if (!list.length) add(note('No hidden channels. Hide one from the long-press menu of any video.'));
      for (const c of list) {
        add(action(c.title || c.id, 'Select to show this channel again', () => {
          blocked.remove(c.id);
          toast(`${c.title || 'Channel'} is visible again`);
          refresh();
        }, { ic: 'close' }));
      }
      break;
    }
    case 'data':
      add(
        action('Export backup', 'Settings, subscriptions, history and playlists as a file', () => downloadFile(`smarttube-web-backup-${new Date().toISOString().slice(0, 10)}.json`, exportAll()), { ic: 'download' }),
        action('Import file', 'A backup, Google Takeout subscriptions.csv, NewPipe/FreeTube JSON or OPML', importSubscriptionsFile, { ic: 'upload' }),
        action('Import from Google account', 'Needs an OAuth client ID (Google account section)', importGoogle, { ic: 'account' }),
        heading('Clean up'),
        toggle('Pause search history', 'ui.pauseSearchHistory'),
        action('Clear search history', `${searches.all().length} searches`, () => {
          searches.clear();
          toast('Search history cleared');
          refresh();
        }, { ic: 'delete' }),
        action('Clear watch history', `${watchHistory.all().length} videos`, async () => {
          if (await showConfirm({ title: 'Clear watch history?', text: 'Resume positions are removed too.', confirm: 'Clear', danger: true })) {
            watchHistory.clear();
            refresh();
          }
        }, { ic: 'delete' }),
        action('Clear cached results', 'Fetch everything fresh', () => {
          clearCache();
          toast('Cache cleared');
        }, { ic: 'delete' }),
        action('Reset settings', 'Keeps your library', async () => {
          if (await showConfirm({ title: 'Reset all settings?', text: 'API keys and preferences go back to defaults. Your library stays.', confirm: 'Reset', danger: true })) {
            resetSettings();
            applyTheme();
            refresh();
          }
        }, { ic: 'history', danger: true }),
        action('Erase everything', 'Settings, subscriptions, history and playlists', async () => {
          if (await showConfirm({ title: 'Erase all data?', text: 'Export a backup first if you might want it back.', confirm: 'Erase everything', danger: true })) {
            clearAll();
            clearCache();
            applyTheme();
            go('#/', { replace: true });
          }
        }, { ic: 'delete', danger: true }),
      );
      break;
    case 'about':
      add(
        note(`<b>SmartTube Web ${VERSION}</b> is an unofficial browser port of <a class="focusable" href="https://github.com/yuliskov/SmartTube" target="_blank" rel="noopener">SmartTube</a> by Yuriy Liskov. It is not affiliated with YouTube or Google.`),
        heading('Remote & keyboard'),
        note(`<table class="keys">
          <tr><td>Arrows / D-pad</td><td>Move · seek when the video is playing</td></tr>
          <tr><td>Enter / OK</td><td>Select · play/pause</td></tr>
          <tr><td>Hold Enter / Menu key</td><td>Options for the focused item</td></tr>
          <tr><td>Esc / Back</td><td>Go back · hide controls</td></tr>
          <tr><td>Space · K</td><td>Play/pause</td></tr>
          <tr><td>J · L</td><td>Back / forward 10 s</td></tr>
          <tr><td>Shift+N · Shift+P</td><td>Next / previous video</td></tr>
          <tr><td>&lt; · &gt;</td><td>Slower / faster</td></tr>
          <tr><td>C · F · M · I</td><td>Subtitles · fullscreen · mute · picture-in-picture</td></tr>
          <tr><td>0–9</td><td>Jump to 0–90%</td></tr>
          <tr><td>S · /</td><td>Skip segment · search</td></tr>
          <tr><td>Gamepad</td><td>D-pad/stick move · A select · B back · Start play/pause</td></tr></table>`),
        heading('Credits'),
        note('Community data from <a class="focusable" href="https://sponsor.ajay.app" target="_blank" rel="noopener">SponsorBlock</a> and <a class="focusable" href="https://dearrow.ajay.app" target="_blank" rel="noopener">DeArrow</a> (Ajay Ramachandran, CC BY-NC-SA 4.0), and <a class="focusable" href="https://returnyoutubedislike.com" target="_blank" rel="noopener">Return YouTube Dislike</a>. Optional streaming through <a class="focusable" href="https://invidious.io" target="_blank" rel="noopener">Invidious</a>.'),
      );
      break;
  }
}

let refresh = () => {};

export default function settingsView({ root, params }) {
  let section = SECTIONS[params[0]] ? params[0] : 'source';
  root.classList.add('settings-view');
  const wrap = el(`<div class="settings"><nav class="settings-nav" data-nav-memory aria-label="Settings sections"><h1>${icon('settings')}Settings</h1></nav><div class="settings-pane" role="region"></div></div>`);
  root.appendChild(wrap);
  const nav = wrap.querySelector('.settings-nav');
  const pane = wrap.querySelector('.settings-pane');
  for (const [k, sct] of Object.entries(SECTIONS)) {
    const b = el(`<button class="settings-tab focusable" data-k="${k}">${icon(sct.icon)}<span>${esc(sct.title)}</span></button>`);
    b.addEventListener('click', () => {
      section = k;
      history.replaceState(null, '', `#/settings/${k}`);
      draw();
      focusFirst(pane);
    });
    nav.appendChild(b);
  }
  function draw() {
    nav.querySelectorAll('.settings-tab').forEach((b) => b.setAttribute('aria-current', b.dataset.k === section ? 'page' : 'false'));
    pane.innerHTML = `<h2>${esc(SECTIONS[section].title)}</h2>`;
    render(section, pane);
  }
  refresh = () => {
    const focusables = [...pane.querySelectorAll('.focusable')];
    const idx = focusables.indexOf(document.activeElement);
    draw();
    if (idx >= 0) {
      const again = pane.querySelectorAll('.focusable');
      focusEl(again[Math.min(idx, again.length - 1)], { instant: true });
    }
  };
  draw();
  requestAnimationFrame(() => focusEl(nav.querySelector(`[data-k="${section}"]`), { instant: true }));
  return { destroy: () => (refresh = () => {}) };
}
