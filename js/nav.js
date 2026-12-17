// Spatial (D-pad) navigation, remote-control key mapping and gamepad support.

export const FOCUSABLE = '.focusable, button:not([disabled]), input:not([type=hidden]):not([disabled]), textarea, select, a[href]';

const handlers = [];
let fallbackBack = () => history.back();

/** Map a KeyboardEvent from a keyboard, TV remote or media keys to an action name. */
export function keyOf(e) {
  switch (e.key) {
    case 'ArrowLeft':
      return 'left';
    case 'ArrowRight':
      return 'right';
    case 'ArrowUp':
      return 'up';
    case 'ArrowDown':
      return 'down';
    case 'Enter':
    case 'Select':
      return 'enter';
    case 'Escape':
    case 'GoBack':
    case 'BrowserBack':
    case 'Back':
      return 'back';
    case 'Backspace':
      return isTextInput(e.target) ? null : 'back';
    case 'MediaPlayPause':
      return 'playpause';
    case 'MediaPlay':
      return 'play';
    case 'MediaPause':
      return 'pause';
    case 'MediaStop':
      return 'stop';
    case 'MediaTrackNext':
      return 'next';
    case 'MediaTrackPrevious':
      return 'prev';
    case 'MediaFastForward':
      return 'ff';
    case 'MediaRewind':
      return 'rewind';
    case 'ContextMenu':
      return 'menu';
  }
  // Legacy TV key codes (webOS, Tizen, Fire TV browsers).
  switch (e.keyCode) {
    case 461: // webOS back
    case 10009: // Tizen back
    case 8:
      return isTextInput(e.target) ? null : 'back';
    case 415:
      return 'play';
    case 19:
      return 'pause';
    case 413:
      return 'stop';
    case 417:
      return 'ff';
    case 412:
      return 'rewind';
    case 179:
      return 'playpause';
    case 176:
      return 'next';
    case 177:
      return 'prev';
    case 93:
      return 'menu';
  }
  return null;
}

export function isTextInput(el) {
  return el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'range', 'file'].includes(el.type)));
}

/** Register a key handler; the most recent gets keys first. Return true to consume. */
export function pushKeyHandler(fn) {
  handlers.push(fn);
  return () => {
    const i = handlers.lastIndexOf(fn);
    if (i >= 0) handlers.splice(i, 1);
  };
}

export function setBackFallback(fn) {
  fallbackBack = fn;
}

export function isVisible(el) {
  if (!el.isConnected) return false;
  if (el.checkVisibility) {
    if (!el.checkVisibility({ checkVisibilityCSS: true, checkOpacity: false })) return false;
  } else if (!el.getClientRects().length) return false;
  if (el.closest('[inert]')) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

/** The top-most open modal/overlay, or the whole document. */
export function activeScope() {
  const scopes = Array.from(document.querySelectorAll('.scope')).filter((s) => isVisible(s));
  return scopes.at(-1) || document.body;
}

function candidates(scope) {
  return Array.from(scope.querySelectorAll(FOCUSABLE)).filter((el) => el.tabIndex >= 0 && !el.classList.contains('nofocus') && isVisible(el) && activeScopeOf(el) === scope);
}

function activeScopeOf(el) {
  return el.closest('.scope') || document.body;
}

export function focusEl(el, opts = {}) {
  if (!el) return;
  el.focus({ preventScroll: true });
  scrollIntoViewSmart(el, opts.instant);
}

function scrollIntoViewSmart(el, instant) {
  const behavior = instant || document.body.classList.contains('no-anim') ? 'auto' : 'smooth';
  const row = el.closest('.row-items');
  if (row) {
    // Keep the focused card a little in from the left edge, like a TV row.
    const r = el.getBoundingClientRect();
    const rr = row.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(row).paddingLeft) || 0;
    if (r.left < rr.left + pad || r.right > rr.right - pad) {
      row.scrollTo({ left: row.scrollLeft + (r.left - rr.left) - pad, behavior });
    }
    const section = el.closest('.row') || row;
    section.scrollIntoView({ block: el.closest('[data-scroll-start]') ? 'start' : 'center', behavior });
    return;
  }
  el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior });
}

export function focusFirst(root = activeScope()) {
  const pref = root.querySelector('[data-autofocus]');
  if (pref && isVisible(pref)) return focusEl(pref, { instant: true });
  const list = candidates(root.classList?.contains('scope') ? root : activeScope()).filter((e) => root.contains(e));
  const main = list.find((e) => e.classList.contains('card') && !e.closest('#sidebar')) || list.find((e) => !e.closest('#sidebar')) || list[0];
  if (main) focusEl(main, { instant: true });
}

export function move(dir) {
  const scope = activeScope();
  const cur = document.activeElement;
  if (!cur || cur === document.body || !scope.contains(cur) || !isVisible(cur)) {
    focusFirst(scope);
    return true;
  }
  const r = cur.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const horiz = dir === 'left' || dir === 'right';
  const vw = window.innerWidth;
  let best = null;
  let bestScore = Infinity;
  let bestLoose = null;
  let bestLooseScore = Infinity;
  for (const c of candidates(scope)) {
    if (c === cur || c.contains(cur) || cur.contains(c)) continue;
    const cr = c.getBoundingClientRect();
    // Cards scrolled out of a row should not be targets for up/down moves.
    if (!horiz && (cr.right < 0 || cr.left > vw)) continue;
    const ccx = cr.left + cr.width / 2;
    const ccy = cr.top + cr.height / 2;
    let primary, ortho, strict;
    if (dir === 'right') {
      primary = cr.left - r.right;
      strict = cr.left >= r.right - 2;
      if (ccx <= cx) continue;
      ortho = gap(cr.top, cr.bottom, r.top, r.bottom);
    } else if (dir === 'left') {
      primary = r.left - cr.right;
      strict = cr.right <= r.left + 2;
      if (ccx >= cx) continue;
      ortho = gap(cr.top, cr.bottom, r.top, r.bottom);
    } else if (dir === 'down') {
      primary = cr.top - r.bottom;
      strict = cr.top >= r.bottom - 2;
      if (ccy <= cy) continue;
      ortho = gap(cr.left, cr.right, r.left, r.right);
    } else {
      primary = r.top - cr.bottom;
      strict = cr.bottom <= r.top + 2;
      if (ccy >= cy) continue;
      ortho = gap(cr.left, cr.right, r.left, r.right);
    }
    const centerDiff = horiz ? Math.abs(ccy - cy) : Math.abs(ccx - cx);
    const score = Math.max(0, primary) + ortho * 4 + centerDiff * 0.15;
    if (strict) {
      if (score < bestScore) {
        bestScore = score;
        best = c;
      }
    } else if (score < bestLooseScore) {
      bestLooseScore = score;
      bestLoose = c;
    }
  }
  let target = best || bestLoose;
  if (!target) return false;
  // Restore the last focused item when entering a remembered group (a row, the sidebar).
  const group = target.closest('[data-nav-memory]');
  if (group && group !== cur.closest('[data-nav-memory]') && group.__last && group.__last.isConnected && isVisible(group.__last)) {
    target = group.__last;
  }
  focusEl(target);
  return true;
}

function gap(a1, a2, b1, b2) {
  if (a2 < b1) return b1 - a2;
  if (b2 < a1) return a1 - b2;
  return 0;
}

const LONG_PRESS = 550;
let enterTimer = null;
let enterTarget = null;
let longFired = false;

function onKeyDown(e) {
  if (e.target?.closest?.('.no-nav')) return;
  document.body.classList.add('kbd');
  const action = keyOf(e);
  if (!action) return;
  for (let i = handlers.length - 1; i >= 0; i--) {
    if (handlers[i](action, e) === true) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
  }
  const el = document.activeElement;
  if (['left', 'right', 'up', 'down'].includes(action)) {
    if (isTextInput(el) && horizontalTextMove(el, action)) return;
    if (el?.tagName === 'INPUT' && el.type === 'range' && (action === 'left' || action === 'right')) return;
    if (move(action)) e.preventDefault();
    return;
  }
  if (action === 'enter') {
    if (!el || el === document.body) return;
    if (isTextInput(el)) return;
    if (el.dataset.menu !== undefined) {
      // Short press = open, long press = context menu.
      e.preventDefault();
      if (e.repeat) return;
      enterTarget = el;
      longFired = false;
      clearTimeout(enterTimer);
      enterTimer = setTimeout(() => {
        longFired = true;
        el.dispatchEvent(new CustomEvent('longpress', { bubbles: true }));
      }, LONG_PRESS);
      return;
    }
    if (!e.isTrusted || !/^(BUTTON|A|INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) {
      e.preventDefault();
      el.click();
    }
    return;
  }
  if (action === 'menu') {
    if (el && el.dataset.menu !== undefined) {
      e.preventDefault();
      el.dispatchEvent(new CustomEvent('longpress', { bubbles: true }));
    }
    return;
  }
  if (action === 'back') {
    e.preventDefault();
    fallbackBack();
  }
}

function onKeyUp(e) {
  if (keyOf(e) !== 'enter' || !enterTarget) return;
  clearTimeout(enterTimer);
  const el = enterTarget;
  enterTarget = null;
  if (!longFired && document.activeElement === el) el.click();
}

/** Let the caret move inside text fields until it reaches an edge. */
function horizontalTextMove(el, action) {
  if (action === 'up' || action === 'down') return el.tagName === 'TEXTAREA';
  try {
    const { selectionStart: s, selectionEnd: en, value } = el;
    if (s == null) return false;
    if (action === 'left') return !(s === 0 && en === 0);
    return !(s === value.length && en === value.length);
  } catch {
    return false;
  }
}

function onFocusIn(e) {
  const g = e.target.closest?.('[data-nav-memory]');
  if (g) g.__last = e.target;
}

// ---- Gamepad: D-pad / left stick / A / B / Start ----
const PAD_MAP = { 12: 'ArrowUp', 13: 'ArrowDown', 14: 'ArrowLeft', 15: 'ArrowRight', 0: 'Enter', 1: 'Escape', 9: 'MediaPlayPause', 4: 'MediaTrackPrevious', 5: 'MediaTrackNext', 2: 'ContextMenu' };
let padRaf = 0;
const padState = new Map();

function pollPads() {
  const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [];
  if (!pads.length) {
    padRaf = 0;
    return;
  }
  const now = performance.now();
  for (const pad of pads) {
    const pressed = new Set();
    pad.buttons.forEach((b, i) => b.pressed && PAD_MAP[i] && pressed.add(PAD_MAP[i]));
    const [ax = 0, ay = 0] = pad.axes;
    if (ax < -0.6) pressed.add('ArrowLeft');
    if (ax > 0.6) pressed.add('ArrowRight');
    if (ay < -0.6) pressed.add('ArrowUp');
    if (ay > 0.6) pressed.add('ArrowDown');
    for (const key of new Set([...pressed, ...[...padState.keys()].filter((k) => k.startsWith(pad.index + ':')).map((k) => k.split(':')[1])])) {
      const id = pad.index + ':' + key;
      const st = padState.get(id);
      if (pressed.has(key)) {
        if (!st) {
          padState.set(id, { t: now, next: now + 400 });
          fire('keydown', key, false);
        } else if (key.startsWith('Arrow') && now >= st.next) {
          st.next = now + 110;
          fire('keydown', key, true);
        }
      } else if (st) {
        padState.delete(id);
        fire('keyup', key, false);
      }
    }
  }
  padRaf = requestAnimationFrame(pollPads);
}

function fire(type, key, repeat) {
  const target = document.activeElement || document.body;
  target.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true, repeat }));
}

export function initNav() {
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('keyup', onKeyUp);
  document.addEventListener('focusin', onFocusIn);
  document.addEventListener('pointerdown', () => document.body.classList.remove('kbd'), { passive: true });
  window.addEventListener('gamepadconnected', () => {
    if (!padRaf) padRaf = requestAnimationFrame(pollPads);
  });
}
