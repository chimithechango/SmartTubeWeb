// Search with suggestions, search history, voice input and filters.

import { el, esc, debounce } from '../util.js';
import { api, suggestions } from '../api/index.js';
import { grid, showMenu, emptyState, toast } from '../ui.js';
import { go } from '../router.js';
import { searches, hasBackend, getSettings } from '../store.js';
import { icon } from '../icons.js';
import { focusEl } from '../nav.js';

const FILTERS = {
  type: { label: 'Type', options: { all: 'All', video: 'Videos', channel: 'Channels', playlist: 'Playlists' } },
  sort: { label: 'Sort by', options: { relevance: 'Relevance', date: 'Upload date', viewCount: 'View count', rating: 'Rating' } },
  date: { label: 'Upload date', options: { '': 'Any time', hour: 'Last hour', today: 'Today', week: 'This week', month: 'This month', year: 'This year' } },
  duration: { label: 'Duration', options: { '': 'Any length', short: 'Under 4 minutes', medium: '4–20 minutes', long: 'Over 20 minutes' } },
};

function searchHash(q, f = {}) {
  const p = new URLSearchParams({ q });
  for (const [k, v] of Object.entries(f)) if (v && !(k === 'type' && v === 'all') && !(k === 'sort' && v === 'relevance')) p.set(k, v);
  return `#/search?${p}`;
}

export default function searchView({ root, query }) {
  const q = query.q || '';
  const filters = { type: query.type || 'all', sort: query.sort || 'relevance', date: query.date || '', duration: query.duration || '' };
  root.classList.add('search-view');
  const bar = el(`<div class="search-bar">
    <form class="search-form" role="search">
      <label for="search-input" class="sr-only">Search videos</label>
      ${icon('search', 'search-ic')}
      <input id="search-input" class="input focusable" type="search" placeholder="Search" value="${esc(q)}" autocomplete="off" spellcheck="false" enterkeyhint="search" ${q ? '' : 'data-autofocus'}>
    </form>
    <button class="icon-btn focusable" data-voice title="Voice search" aria-label="Voice search">${icon('mic')}</button>
  </div>`);
  root.appendChild(bar);
  const input = bar.querySelector('input');
  const sugg = el('<div class="suggestions" role="listbox" aria-label="Suggestions"></div>');
  root.appendChild(sugg);

  const submit = (text) => {
    text = text.trim();
    if (!text) return;
    searches.add(text);
    go(searchHash(text, q ? filters : {}));
  };
  bar.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    submit(input.value);
  });

  const renderList = (items, kind) => {
    sugg.innerHTML = '';
    for (const s of items) {
      const b = el(`<button class="sugg focusable" role="option">${icon(kind === 'history' ? 'history' : 'search')}<span>${esc(s)}</span></button>`);
      b.addEventListener('click', () => submit(s));
      if (kind === 'history') {
        b.dataset.menu = '';
        const rm = async (e) => {
          e.preventDefault();
          const c = await showMenu({ title: s, items: [{ label: 'Search', icon: 'search', id: 'go' }, { label: 'Remove from search history', icon: 'delete', id: 'rm' }] });
          if (c?.id === 'go') submit(s);
          if (c?.id === 'rm') {
            searches.remove(s);
            b.remove();
          }
        };
        b.addEventListener('longpress', rm);
        b.addEventListener('contextmenu', rm);
      }
      sugg.appendChild(b);
    }
  };

  const showHistory = () => {
    const h = searches.all().slice(0, 12);
    if (h.length) renderList(h, 'history');
    else sugg.innerHTML = '';
  };

  let seq = 0;
  const updateSuggestions = debounce(async () => {
    const text = input.value;
    const my = ++seq;
    if (!text.trim()) {
      if (!q) showHistory();
      else sugg.innerHTML = '';
      return;
    }
    const past = searches.all().filter((s) => s.toLowerCase().startsWith(text.toLowerCase())).slice(0, 3);
    const list = await suggestions(text);
    if (my !== seq) return;
    renderList([...past, ...list.filter((s) => !past.includes(s))].slice(0, 10), 'suggest');
  }, 200);
  input.addEventListener('input', updateSuggestions);

  // Voice search through the Web Speech API, where the browser has it.
  const voice = bar.querySelector('[data-voice]');
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) voice.remove();
  else
    voice.addEventListener('click', () => {
      const rec = new SR();
      rec.lang = getSettings().lang;
      rec.interimResults = true;
      voice.classList.add('listening');
      toast('Listening…', { timeout: 2000 });
      rec.onresult = (e) => {
        const text = Array.from(e.results)
          .map((r) => r[0].transcript)
          .join('');
        input.value = text;
        if (e.results[e.results.length - 1].isFinal) submit(text);
      };
      rec.onerror = (e) => toast(e.error === 'not-allowed' ? 'Microphone access was blocked. Allow it in the browser to use voice search.' : 'Voice search did not catch that. Try again.');
      rec.onend = () => voice.classList.remove('listening');
      rec.start();
    });

  if (!q) {
    showHistory();
    if (!hasBackend()) root.appendChild(emptyState({ title: 'Add a video source to search', text: 'Search needs a YouTube API key or an Invidious server.', action: () => go('#/settings/source'), actionLabel: 'Set up a video source', icon: 'search' }));
    requestAnimationFrame(() => focusEl(input, { instant: true }));
    return;
  }

  // Filter chips
  const chips = el('<div class="chips" role="toolbar" aria-label="Search filters"></div>');
  for (const [key, f] of Object.entries(FILTERS)) {
    const cur = filters[key];
    const b = el(`<button class="chip focusable${cur && cur !== 'all' && cur !== 'relevance' ? ' active' : ''}">${esc(f.label)}: ${esc(f.options[cur] ?? cur)}</button>`);
    b.addEventListener('click', async () => {
      const c = await showMenu({ title: f.label, items: Object.entries(f.options).map(([v, label]) => ({ label, v, checked: v === cur })) });
      if (c) go(searchHash(q, { ...filters, [key]: c.v }), { replace: true });
    });
    chips.appendChild(b);
  }
  root.appendChild(chips);

  if (!hasBackend()) {
    root.appendChild(emptyState({ title: 'Add a video source to search', action: () => go('#/settings/source'), actionLabel: 'Set up a video source', icon: 'search' }));
    return;
  }
  const g = grid({
    load: (next) => api().search(q, filters, next),
    empty: { title: `No results for “${q}”`, text: 'Try different words or remove some filters.', icon: 'search' },
  });
  root.appendChild(g);
  return { destroy: () => g.destroy() };
}
