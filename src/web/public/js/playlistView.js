import { state, $, escapeHtml, isYouTubePlaylistUrl } from './state.js';
import { request, showError } from './api.js';

export async function loadPlaylists() {
  try {
    renderPlaylists(await request('/api/playlists'));
  } catch (err) {
    showError(err);
  }
}

function renderPlaylists(playlists) {
  const grid = $('#playlists-grid');
  if (!playlists || playlists.length === 0) {
    grid.innerHTML = '<p class="empty-state">No playlists yet</p>';
    return;
  }

  grid.innerHTML = playlists
    .map(
      (p) => `
    <button class="playlist-card" data-id="${p.id}">
      <span class="playlist-card-name">${p.is_public ? '🌐' : '🔒'} ${escapeHtml(p.name)}</span>
      <span class="playlist-card-meta">${p.trackCount} tracks</span>
    </button>
  `
    )
    .join('');

  grid.querySelectorAll('.playlist-card').forEach((card) => {
    card.addEventListener('click', () => openPlaylistDetail(parseInt(card.dataset.id)));
  });
}

async function openPlaylistDetail(id) {
  state.currentPlaylistId = id;
  try {
    const data = await request(`/api/playlists/${id}`);
    if (id !== state.currentPlaylistId) return; // the user went back or opened another

    $('#playlist-detail-name').textContent = data.name;
    $('#playlists-grid').hidden = true;
    $('#playlist-create-btn').hidden = true;
    $('#playlist-detail').hidden = false;

    renderPlaylistTracks(data.tracks || []);
  } catch (err) {
    showError(err);
  }
}

/** Load a changed playlist again, if it is still the open one. */
function refreshPlaylist(id) {
  if (id === state.currentPlaylistId) openPlaylistDetail(id);
}

function renderPlaylistTracks(tracks) {
  const list = $('#playlist-tracks-list');
  if (!tracks.length) {
    list.innerHTML = '<p class="empty-state">No tracks in this playlist</p>';
    return;
  }

  list.innerHTML = tracks
    .map(
      (t, i) => `
    <div class="playlist-track-item">
      <span class="playlist-track-pos">${i + 1}</span>
      <span class="playlist-track-title">${escapeHtml(t.title)}</span>
      <button class="playlist-track-remove" data-id="${t.id}" title="Remove">✕</button>
    </div>
  `
    )
    .join('');

  list.querySelectorAll('.playlist-track-remove').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const playlistId = state.currentPlaylistId;
      try {
        await request(`/api/playlists/${playlistId}/tracks/${btn.dataset.id}`, {
          method: 'DELETE',
        });
        refreshPlaylist(playlistId);
      } catch (err) {
        showError(err);
      }
    });
  });
}

$('#playlist-back-btn').addEventListener('click', () => {
  state.currentPlaylistId = null;
  $('#playlist-detail').hidden = true;
  $('#playlists-grid').hidden = false;
  $('#playlist-create-btn').hidden = false;
  loadPlaylists();
});

$('#playlist-enqueue-btn').addEventListener('click', async () => {
  if (!state.currentPlaylistId || !state.currentGuildId) return;
  const btn = $('#playlist-enqueue-btn');
  btn.disabled = true;
  btn.textContent = '⏳ Loading...';
  try {
    const { added, total } = await request(`/api/playlists/${state.currentPlaylistId}/play`, {
      method: 'POST',
      body: { guild: state.currentGuildId },
    });
    if (added === 0) throw new Error('None of the tracks could be played.');
    if (added < total)
      showError(new Error(`${total - added} of ${total} tracks could not be added.`));
    btn.textContent = '✅ Enqueued!';
    setTimeout(() => {
      btn.textContent = '▶ Play All';
      btn.disabled = false;
    }, 2000);
  } catch (err) {
    showError(err);
    btn.textContent = '❌ Failed';
    setTimeout(() => {
      btn.textContent = '▶ Play All';
      btn.disabled = false;
    }, 2000);
  }
});

$('#playlist-delete-btn').addEventListener('click', async () => {
  if (!state.currentPlaylistId) return;
  if (!confirm('Delete this playlist?')) return;
  try {
    await request(`/api/playlists/${state.currentPlaylistId}`, { method: 'DELETE' });
    $('#playlist-back-btn').click();
  } catch (err) {
    showError(err);
  }
});

// ─── Add song / bulk import ───
(function setupPlaylistAddSong() {
  const input = $('#playlist-add-input');
  const btn = $('#playlist-add-btn');
  if (!input || !btn) return;

  async function submit() {
    const query = input.value.trim();
    const playlistId = state.currentPlaylistId;
    if (!query || !playlistId) return;

    const originalText = btn.textContent;
    btn.disabled = true;
    btn.textContent = '⏳';

    try {
      // YouTube playlist URL → bulk import
      if (isYouTubePlaylistUrl(query)) {
        const data = await request(`/api/playlists/${playlistId}/import`, {
          method: 'POST',
          body: { url: query },
        });

        const label = data.playlistTitle ? `"${data.playlistTitle}"` : 'playlist';
        btn.textContent = `✅ ${data.added} tracks`;
        btn.title = `Imported ${data.added} of ${data.total} tracks from ${label}`;
        input.value = '';
        refreshPlaylist(playlistId);
        setTimeout(() => {
          btn.textContent = originalText;
          btn.disabled = false;
          btn.title = '';
        }, 3000);
        return;
      }

      // Single track search
      const { tracks } = await request(`/api/player/search?query=${encodeURIComponent(query)}`);
      if (!tracks || !tracks.length) throw new Error('No results found');

      const track = tracks[0];
      await request(`/api/playlists/${playlistId}/tracks`, {
        method: 'POST',
        body: {
          title: track.title,
          url: track.url,
          duration_ms: track.durationMs,
          thumbnail: track.thumbnail,
        },
      });

      btn.textContent = '✅';
      input.value = '';
      refreshPlaylist(playlistId);
      setTimeout(() => {
        btn.textContent = originalText;
        btn.disabled = false;
      }, 2000);
    } catch (err) {
      showError(err);
      btn.textContent = '❌';
      setTimeout(() => {
        btn.textContent = originalText;
        btn.disabled = false;
      }, 3000);
    }
  }

  btn.addEventListener('click', submit);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submit();
  });
})();

// ─── Create playlist ───
$('#playlist-create-btn').addEventListener('click', () => {
  $('#playlist-create-form').hidden = false;
  $('#playlist-name-input').focus();
});

$('#playlist-cancel-btn').addEventListener('click', () => {
  $('#playlist-create-form').hidden = true;
  $('#playlist-name-input').value = '';
});

$('#playlist-save-btn').addEventListener('click', async () => {
  const name = $('#playlist-name-input').value.trim();
  if (!name) return;

  try {
    await request('/api/playlists', {
      method: 'POST',
      // is_public=true so Discord slash commands can discover web-created playlists
      body: {
        name,
        ownerId: 'dashboard',
        guildId: state.currentGuildId,
        is_public: true,
      },
    });
    $('#playlist-create-form').hidden = true;
    $('#playlist-name-input').value = '';
    loadPlaylists();
  } catch (err) {
    showError(err);
  }
});
