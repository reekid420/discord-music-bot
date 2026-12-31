import { state, $ } from './state.js';
import { request, showError } from './api.js';

/**
 * Play a search query / URL through the bot.
 * @param {string} query
 * @returns {Promise<{ track: string, isPlaylist: boolean, trackCount?: number }>}
 */
async function playQuery(query) {
  if (!state.currentGuildId) {
    throw new Error('Select a server first using the dropdown at the top.');
  }
  return request('/api/player/play', {
    method: 'POST',
    body: { guild: state.currentGuildId, query },
  });
}

/** Wire a search input + button pair to playQuery(). */
export function setupSearchBar(inputId, btnId) {
  const input = $(`#${inputId}`);
  const btn = $(`#${btnId}`);
  if (!input || !btn) return;

  const originalText = btn.textContent;

  async function submit() {
    const query = input.value.trim();
    if (!query) return;

    btn.disabled = true;
    btn.textContent = '⏳';

    try {
      const result = await playQuery(query);
      btn.textContent =
        result.isPlaylist && result.trackCount ? `✅ ${result.trackCount} tracks` : '✅';
      input.value = '';
      setTimeout(() => {
        btn.textContent = originalText;
        btn.disabled = false;
      }, 2500);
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
}
