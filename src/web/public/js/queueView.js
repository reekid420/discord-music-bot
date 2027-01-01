import { state, $, escapeHtml } from './state.js';
import { request, showError } from './api.js';
import { fetchPlayerState } from './nowPlaying.js';
import { handleHtml, sortableList } from './reorder.js';

const list = $('#queue-list');

const receiveQueue = sortableList(list, {
  drawRows,
  async send(guild, { before, from, to }) {
    await request('/api/queue/move', {
      method: 'POST',
      body: { guild, from: from + 1, to: to + 1, id: before[from].id, toId: before[to].id },
    });
    state.queueRevision += 1; // an answer that is still on its way has the old order
  },
  refresh: fetchPlayerState,
  onError: showError,
});

/** Show a queue from the server, unless the user is moving a track. Then it waits. */
export function renderQueueFromState(tracks) {
  // The place in the list is the position
  const items = (tracks ?? []).map(({ position: _, ...track }) => track);
  receiveQueue(items, state.currentGuildId);
}

function drawRows(tracks) {
  if (tracks.length === 0) {
    list.innerHTML = '<p class="empty-state">Queue is empty</p>';
    return;
  }

  list.innerHTML = tracks
    .map(
      (t, i) => `
    <div class="queue-item">
      ${handleHtml(i + 1, 'queue-pos')}
      ${t.thumbnail ? '<img class="queue-thumb" alt="">' : '<div class="queue-thumb"></div>'}
      <div class="queue-info">
        <div class="queue-title">${escapeHtml(t.title)}</div>
        <div class="queue-artist">${escapeHtml(t.artist || 'Unknown')} • ${escapeHtml(t.duration || '?:??')}</div>
      </div>
      <span class="queue-duration">${escapeHtml(t.requestedBy)}</span>
      <button class="queue-remove" title="Remove">✕</button>
    </div>
  `
    )
    .join('');

  // Set as a property, so a thumbnail address can never add markup
  const withThumbnail = tracks.filter((t) => t.thumbnail);
  list.querySelectorAll('img.queue-thumb').forEach((img, i) => {
    img.src = withThumbnail[i].thumbnail;
  });

  list.querySelectorAll('.queue-remove').forEach((btn, i) => {
    btn.addEventListener('click', () =>
      request(`/api/queue/${i + 1}?guild=${state.currentGuildId}&id=${tracks[i].id}`, {
        method: 'DELETE',
      }).catch((err) => {
        showError(err);
        fetchPlayerState();
      })
    );
  });
}

$('#queue-shuffle').addEventListener('click', () =>
  request('/api/queue/shuffle', {
    method: 'POST',
    body: { guild: state.currentGuildId },
  }).catch(showError)
);
