// Subscriptions feed (#/subscriptions) and subscribed channels (#/channels).

import { el } from '../util.js';
import { api } from '../api/index.js';
import { grid, staticRow, emptyState, toast } from '../ui.js';
import { subs, hasBackend } from '../store.js';
import { go } from '../router.js';
import { pageHeader } from './home.js';
import { icon } from '../icons.js';

export default function subscriptionsView({ root, params }) {
  const channelsOnly = params[0] === 'channels';
  const list = subs.all();
  root.appendChild(pageHeader(channelsOnly ? 'Channels' : 'Subscriptions', channelsOnly ? 'channels' : 'subscriptions', `<button class="btn ghost focusable" data-import>${icon('upload')}<span>Import</span></button>`));
  root.querySelector('[data-import]').addEventListener('click', () => go('#/settings/data'));

  if (!list.length) {
    root.appendChild(
      emptyState({
        title: 'No subscriptions yet',
        text: 'Subscribe from any channel page, or import your subscriptions from a Google account, Google Takeout or NewPipe.',
        action: () => go('#/settings/data'),
        actionLabel: 'Import subscriptions',
        icon: 'subscriptions',
      }),
    );
    return;
  }
  const channels = list.map((c) => ({ type: 'channel', id: c.id, title: c.title, thumb: c.thumb }));
  if (channelsOnly) {
    const g = grid({ load: async () => ({ items: channels, next: null }), layout: 'channels', ctx: { onChanged: () => go('#/channels', { replace: true }) } });
    root.appendChild(g);
    return { destroy: () => g.destroy() };
  }
  root.appendChild(staticRow('Channels', channels, { kind: 'channels', more: () => go('#/channels') }));
  if (!hasBackend()) {
    root.appendChild(emptyState({ title: 'Add a video source to load new uploads', action: () => go('#/settings/source'), actionLabel: 'Set up a video source', icon: 'subscriptions' }));
    return;
  }
  const head = el('<h2 class="section-title">Latest uploads</h2>');
  root.appendChild(head);
  let all = null;
  const PAGE = 40;
  const g = grid({
    load: async (next = 0) => {
      if (!all) {
        all = await api().feed(list.map((c) => c.id));
        if (list.length > 60) toast(`Loaded uploads from ${list.length} channels`);
      }
      const items = all.slice(next, next + PAGE);
      return { items, next: next + PAGE < all.length ? next + PAGE : null };
    },
    empty: { title: 'No recent uploads', text: 'Your channels have not posted anything recently.', icon: 'subscriptions' },
  });
  root.appendChild(g);
  return { destroy: () => g.destroy() };
}
