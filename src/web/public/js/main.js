import { state, $, $$, pickGuild } from './state.js';
import { request, loginErrorText, showError, hideError, onSignedOut } from './api.js';
import { initSocket, closeSocket } from './socket.js';
import { applyPlayerState, applyQueue, fetchPlayerState, setPlayerState } from './nowPlaying.js';
import { setupSearchBar } from './playback.js';
import { loadPlaylists } from './playlistView.js';
import { loadUploadedFiles } from './uploadView.js';
import { loadSettings } from './settingsView.js';

/* ═══════════════════════════════════════════════
   DJ Miyabi Dashboard — entry point
   ═══════════════════════════════════════════════ */

setupSearchBar('search-input', 'search-btn');

// ─── Auth ───
function showLogin() {
  clearTimeout(guildRetry);
  closeSocket();
  hideError();
  applyPlayerState({ active: false }); // also ends the regular refresh
  $('#login-screen').hidden = false;
  $('#dashboard').hidden = true;
}

onSignedOut(showLogin);

function showDashboardUI() {
  $('#login-screen').hidden = true;
  $('#dashboard').hidden = false;
}

$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const password = $('#login-password').value;
  const errEl = $('#login-error');
  errEl.hidden = true;

  try {
    await request('/api/login', { method: 'POST', body: { password } });
    enterDashboard();
  } catch (err) {
    errEl.textContent = loginErrorText(err);
    errEl.hidden = false;
  }
});

$('#logout-btn').addEventListener('click', async () => {
  try {
    await request('/api/logout', { method: 'POST' });
    showLogin();
  } catch (err) {
    showError(err); // still signed in, so stay here
  }
});

// ─── Guilds ───
const GUILD_KEY = 'miyabi.guild';
const GUILD_RETRY_MS = 3000;
let guildRetry;

function rememberedGuild() {
  try {
    return localStorage.getItem(GUILD_KEY);
  } catch {
    return null; // storage is turned off
  }
}

function rememberGuild(guildId) {
  try {
    localStorage.setItem(GUILD_KEY, guildId);
  } catch {
    // storage is turned off: the first server opens next time
  }
}

async function loadGuilds() {
  clearTimeout(guildRetry);
  let guilds;
  try {
    guilds = await request('/api/guilds');
  } catch (err) {
    // The bot is still starting, or restarting. Signed out is the one failure not to retry.
    if (err.status !== 401) guildRetry = setTimeout(loadGuilds, GUILD_RETRY_MS);
    return;
  }

  const select = $('#guild-selector');
  select.innerHTML = '';
  if (guilds.length === 0) {
    select.innerHTML = '<option value="">No guilds</option>';
    return;
  }

  guilds.forEach((g) => {
    const opt = document.createElement('option');
    opt.value = g.id;
    opt.textContent = g.name;
    select.appendChild(opt);
  });
  selectGuild(pickGuild(guilds, rememberedGuild()));
}

$('#guild-selector').addEventListener('change', (e) => {
  if (!e.target.value) return;
  rememberGuild(e.target.value);
  selectGuild(e.target.value);
});

function selectGuild(guildId) {
  // The buttons act on the new server from here on, so stop showing the old one
  if (guildId !== state.currentGuildId) applyPlayerState({ active: false });
  state.currentGuildId = guildId;
  $('#guild-selector').value = guildId;
  // Without a connection yet, the socket sends this once it has one
  if (state.socket?.connected) state.socket.emit('selectGuild', guildId);
  fetchPlayerState();
  // Reload views that are guild-specific
  loadSettings();
}

// ─── Navigation ───
const phone = window.matchMedia('(max-width: 768px)'); // the same width as in styles.css
$$('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    $$('.nav-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');

    const viewId = btn.dataset.view;
    $$('.view').forEach((v) => v.classList.remove('active'));
    $(`#view-${viewId}`).classList.add('active');
    // The bottom bar is in reach anywhere on the page, so start the new view at its top
    if (phone.matches) window.scrollTo(0, 0);

    // Load view-specific data
    if (viewId === 'playlists') loadPlaylists();
    if (viewId === 'upload') loadUploadedFiles();
    if (viewId === 'settings') loadSettings();
  });
});

$('#mini-open').addEventListener('click', () => $('.nav-btn[data-view="nowplaying"]').click());

// The keyboard covers the bottom of the page, so tell styles.css how much, for the error message
const viewport = window.visualViewport;
function measureKeyboard() {
  const zoomed = viewport.scale > 1.01;
  const covered = zoomed ? 0 : window.innerHeight - viewport.height - viewport.offsetTop;
  document.documentElement.style.setProperty('--keyboard', `${Math.max(0, Math.round(covered))}px`);
}
viewport?.addEventListener('resize', measureKeyboard);
viewport?.addEventListener('scroll', measureKeyboard);

// ─── Boot ───
async function checkAuth() {
  try {
    await request('/api/guilds');
    enterDashboard();
  } catch (err) {
    // 503: signed in, but the bot is still starting
    if (err.status === 503) enterDashboard();
    else showLogin();
  }
}

function enterDashboard() {
  showDashboardUI();
  initSocket({
    onSignedOut: showLogin,
    onPlayerState(data) {
      if (data.guildId === state.currentGuildId) applyPlayerState(data);
    },
    onTrackStart(data) {
      if (data.guildId !== state.currentGuildId) return;
      setPlayerState({
        ...state.playerState,
        active: true,
        currentTrack: data.track,
        paused: false,
        // This event carries no position or length, so ask for them below
        isLive: false,
        progress: { current: 0, total: 0, totalLabel: data.track.duration },
      });
      applyQueue(data.queue);
      fetchPlayerState();
    },
    onQueueUpdate(data) {
      if (data.guildId === state.currentGuildId) applyQueue(data.queue);
    },
    onPlayerDisconnect(data) {
      if (data.guildId === state.currentGuildId) applyPlayerState({ active: false });
    },
  });
  loadGuilds();
}

checkAuth();

// Refresh player state periodically
setInterval(() => {
  if (state.currentGuildId && state.playerState.active) {
    fetchPlayerState();
  }
}, 10000);
