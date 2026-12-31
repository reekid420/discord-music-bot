import { state, $, escapeHtml } from './state.js';
import { request, showError } from './api.js';

export function renderQueueFromState(tracks) {
  const list = $('#queue-list');
  if (!tracks || tracks.length === 0) {
    list.innerHTML = '<p class="empty-state">Queue is empty</p>';
    return;
  }

  list.innerHTML = tracks
    .map(
      (t) => `
    <div class="queue-item" data-pos="${t.position}">
      <span class="queue-pos">${t.position}</span>
      ${t.thumbnail ? '<img class="queue-thumb" alt="">' : '<div class="queue-thumb"></div>'}
      <div class="queue-info">
        <div class="queue-title">${escapeHtml(t.title)}</div>
        <div class="queue-artist">${escapeHtml(t.artist || 'Unknown')} • ${escapeHtml(t.duration || '?:??')}</div>
      </div>
      <span class="queue-duration">${escapeHtml(t.requestedBy)}</span>
      <button class="queue-remove" data-pos="${t.position}" title="Remove">✕</button>
    </div>
  `
    )
    .join('');

  // Set as a property, so a thumbnail address can never add markup
  const withThumbnail = tracks.filter((t) => t.thumbnail);
  list.querySelectorAll('img.queue-thumb').forEach((img, i) => {
    img.src = withThumbnail[i].thumbnail;
  });

  list.querySelectorAll('.queue-remove').forEach((btn) => {
    btn.addEventListener('click', () =>
      request(`/api/queue/${btn.dataset.pos}?guild=${state.currentGuildId}`, {
        method: 'DELETE',
      }).catch(showError)
    );
  });
}

$('#queue-shuffle').addEventListener('click', () =>
  request('/api/queue/shuffle', {
    method: 'POST',
    body: { guild: state.currentGuildId },
  }).catch(showError)
);
