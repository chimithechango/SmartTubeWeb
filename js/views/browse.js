// Category pages (#/browse/music etc.) as an infinite grid.

import { grid, emptyState } from '../ui.js';
import { hasBackend } from '../store.js';
import { go } from '../router.js';
import { BROWSE, browseLoader, pageHeader } from './home.js';

export default function browseView({ root, params }) {
  const kind = BROWSE[params[0]] ? params[0] : 'trending';
  const meta = BROWSE[kind];
  root.appendChild(pageHeader(meta.title, meta.icon));
  if (!hasBackend()) {
    root.appendChild(emptyState({ title: 'No video source yet', text: 'Add a YouTube API key or an Invidious server to browse videos.', action: () => go('#/settings/source'), actionLabel: 'Set up a video source', icon: meta.icon }));
    return;
  }
  const g = grid({ load: browseLoader(kind), filter: kind !== 'shorts' });
  root.appendChild(g);
  return { destroy: () => g.destroy() };
}
