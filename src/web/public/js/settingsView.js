import { state, $ } from './state.js';
import { request, showError } from './api.js';

let loadedGuildId = null; // the server whose settings the form shows
let statusTimer;

export async function loadSettings() {
  const guildId = state.currentGuildId;
  if (!guildId) return;
  try {
    const { settings, roles } = await request(`/api/settings?guild=${guildId}`);
    if (guildId !== state.currentGuildId) return; // another server was picked meanwhile
    loadedGuildId = guildId;

    // DJ Role dropdown
    const djSelect = $('#setting-dj-role');
    djSelect.innerHTML = '<option value="">None</option>';
    roles.forEach((r) => {
      const opt = document.createElement('option');
      opt.value = r.id;
      opt.textContent = r.name;
      if (r.id === settings.dj_role_id) opt.selected = true;
      djSelect.appendChild(opt);
    });

    // Vote threshold
    const vt = Math.round((settings.vote_threshold ?? 0.51) * 100);
    $('#setting-vote-threshold').value = vt;
    $('#vote-threshold-label').textContent = `${vt}%`;

    // Auto-leave
    $('#setting-auto-leave').value = settings.auto_leave_s ?? 300;

    // Default volume
    const volume = settings.default_volume ?? 80;
    $('#setting-default-volume').value = volume;
    $('#default-volume-label').textContent = `${volume}%`;
  } catch (err) {
    showError(err);
  }
}

$('#setting-vote-threshold').addEventListener('input', (e) => {
  $('#vote-threshold-label').textContent = `${e.target.value}%`;
});

$('#setting-default-volume').addEventListener('input', (e) => {
  $('#default-volume-label').textContent = `${e.target.value}%`;
});

$('#settings-save-btn').addEventListener('click', async () => {
  const guildId = state.currentGuildId;
  if (!guildId || loadedGuildId !== guildId) {
    showError(new Error('The settings for this server have not loaded yet. Try again.'));
    loadSettings();
    return;
  }

  const status = $('#settings-status');
  clearTimeout(statusTimer);
  status.hidden = true;
  try {
    await request('/api/settings', {
      method: 'POST',
      body: {
        guild: guildId,
        dj_role_id: $('#setting-dj-role').value || null,
        vote_threshold: parseInt($('#setting-vote-threshold').value) / 100,
        auto_leave_s: parseInt($('#setting-auto-leave').value),
        default_volume: parseInt($('#setting-default-volume').value),
      },
    });
    status.textContent = '✅ Settings saved!';
    status.style.color = 'var(--success)';
    status.hidden = false;
    statusTimer = setTimeout(() => {
      status.hidden = true;
    }, 3000);
  } catch (err) {
    showError(err);
  }
});
