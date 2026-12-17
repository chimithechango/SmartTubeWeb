// Hash router with a small cache of rendered views, so Back restores the exact screen and focus.

import { focusFirst, focusEl, isVisible } from './nav.js';
import { parseQuery } from './util.js';

const routes = [];
const cache = new Map(); // hash -> { node, inst, focus, scroll }
const CACHE_MAX = 6;
const stack = [];
let current = null; // { hash, node, inst, route }
let root = null;
let onRouteChange = () => {};
let replacing = false;

export function defineRoute(pattern, loader, opts = {}) {
  routes.push({ pattern, loader, ...opts });
}

export function go(hash, { replace = false } = {}) {
  if (!hash.startsWith('#')) hash = '#' + hash;
  if (replace && location.hash !== hash) {
    replacing = true;
    location.replace(hash);
  } else if (replace) render(true);
  else if (location.hash === hash) render(true);
  else location.hash = hash;
}

export function back() {
  if (stack.length > 1) history.back();
  else go('#/', { replace: true });
}

export function currentHash() {
  return current?.hash || '';
}

export function invalidate(prefix = '') {
  for (const [h, c] of cache) {
    if (h.startsWith(prefix)) {
      c.inst?.destroy?.();
      c.node.remove();
      cache.delete(h);
    }
  }
}

function match(path) {
  for (const r of routes) {
    const m = r.pattern.exec(path);
    if (m) return { route: r, params: m.slice(1).map((x) => (x == null ? x : decodeURIComponent(x))) };
  }
  return null;
}

function normalized() {
  const h = location.hash || '#/';
  return h === '#' ? '#/' : h;
}

async function render(force = false) {
  const hash = normalized();
  if (!force && current?.hash === hash) return;
  // Maintain an in-app stack to know whether Back can leave the app.
  if (replacing) {
    replacing = false;
    stack.pop();
    stack.push(hash);
  } else if (stack.at(-2) === hash) stack.pop();
  else if (stack.at(-1) !== hash) stack.push(hash);

  const [path, qs] = hash.slice(1).split('?');
  const m = match(path) || match('/');

  // Put the outgoing view away.
  if (current) {
    const out = current;
    out.inst?.hide?.();
    if (out.route.cache !== false && !force) {
      cache.set(out.hash, { node: out.node, inst: out.inst, route: out.route, focus: document.activeElement, scroll: root.scrollTop });
      out.node.hidden = true;
      while (cache.size > CACHE_MAX) {
        const [k, c] = cache.entries().next().value;
        c.inst?.destroy?.();
        c.node.remove();
        cache.delete(k);
      }
    } else {
      out.inst?.destroy?.();
      out.node.remove();
    }
  }

  onRouteChange(path, m.route);

  const hit = !force && cache.get(hash);
  if (hit) {
    cache.delete(hash);
    hit.node.hidden = false;
    current = { hash, node: hit.node, inst: hit.inst, route: hit.route };
    root.scrollTop = hit.scroll;
    hit.inst?.show?.();
    if (hit.focus && hit.focus.isConnected && isVisible(hit.focus)) focusEl(hit.focus, { instant: true });
    else focusFirst(hit.node);
    return;
  }

  const node = document.createElement('div');
  node.className = 'view';
  root.appendChild(node);
  root.scrollTop = 0;
  current = { hash, node, inst: null, route: m.route };
  try {
    const mod = await m.route.loader();
    if (current?.node !== node) return; // navigated away meanwhile
    const inst = await mod.default({ root: node, params: m.params, query: parseQuery(qs) });
    if (current?.node !== node) {
      inst?.destroy?.();
      return;
    }
    current.inst = inst || null;
    if (!node.contains(document.activeElement) || document.activeElement === document.body) focusFirst(node);
  } catch (e) {
    console.error(e);
    node.innerHTML = `<div class="state"><h2>Something went wrong</h2><p>${String(e.message || e)}</p><button class="btn focusable" onclick="location.reload()">Reload</button></div>`;
    focusFirst(node);
  }
}

export function startRouter(viewRoot, changeCb) {
  root = viewRoot;
  onRouteChange = changeCb || onRouteChange;
  window.addEventListener('hashchange', () => render());
  render();
}
