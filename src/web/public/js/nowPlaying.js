import { state, $, formatMs, positionAfter, canSeek, fractionAlong } from './state.js';
import { request, showError } from './api.js';
import { renderQueueFromState } from './queueView.js';

/**
 * Now-playing view: scrubber, progress ticker and transport controls.
 */

/** Replace the player state with one from the server, and draw it. */
export function applyPlayerState(playerState) {
  setPlayerState(playerState);
  applyQueue(playerState.queue);
}

/** Draw a queue the server sent. */
export function applyQueue(tracks) {
  state.queueRevision += 1;
  renderQueueFromState(tracks);
}

/** Change what the page knows about the player, and draw it. */
export function setPlayerState(playerState) {
  const sameTrack = playerState.currentTrack?.url === state.playerState.currentTrack?.url;
  state.playerState = playerState;
  state.playerRevision += 1;
  if (!sameTrack || !canSeek(playerState)) cancelDrag();
  renderNowPlaying();
}

export async function fetchPlayerState() {
  const guildId = state.currentGuildId;
  if (!guildId) return;
  const { playerRevision, queueRevision } = state;
  try {
    const answer = await request(`/api/player?guild=${guildId}`);
    // Drop an answer for another server, or one overtaken by something newer
    if (guildId !== state.currentGuildId) return;
    if (playerRevision === state.playerRevision) setPlayerState(answer);
    if (queueRevision === state.queueRevision) applyQueue(answer.queue);
  } catch (err) {
    console.error('Failed to fetch player state:', err);
  }
}

const scrubber = $('#np-scrubber');
const LOOP_LABELS = { 0: '➡️', 1: '🔂', 2: '🔁' };

export function renderNowPlaying() {
  const { active, currentTrack, isLive, progress, volume, repeatMode } = state.playerState;
  scrubber.setAttribute('aria-disabled', String(!canSeek(state.playerState)));
  renderMiniPlayer();

  if (!active || !currentTrack) {
    $('#np-title').textContent = 'Nothing Playing';
    $('#np-artist').textContent = '—';
    $('#np-requested').textContent = '';
    $('#np-thumbnail').classList.remove('visible');
    $('#np-placeholder').classList.remove('hidden');
    setScrubberPct(0);
    $('#np-current-time').textContent = '0:00';
    $('#np-total-time').textContent = '0:00';
    $('#ctrl-playpause').textContent = '▶';
    stopProgressTracking();
    return;
  }

  $('#np-title').textContent = currentTrack.title || 'Unknown';
  $('#np-artist').textContent = currentTrack.artist || 'Unknown';
  $('#np-requested').textContent = currentTrack.requestedBy
    ? `Requested by ${currentTrack.requestedBy}`
    : '';

  if (currentTrack.thumbnail) {
    $('#np-thumbnail').src = currentTrack.thumbnail;
    $('#np-thumbnail').classList.add('visible');
    $('#np-placeholder').classList.add('hidden');
  } else {
    $('#np-thumbnail').classList.remove('visible');
    $('#np-placeholder').classList.remove('hidden');
  }

  $('#np-total-time').textContent = isLive ? 'Live' : progress?.totalLabel || '0:00';
  startProgressTracking();

  $('#ctrl-playpause').textContent = state.playerState.paused ? '▶' : '⏸';
  if (volume !== undefined) {
    $('#ctrl-volume').value = volume;
    $('#volume-label').textContent = `${volume}%`;
  }

  $('#ctrl-loop').textContent = LOOP_LABELS[repeatMode] || '➡️';
  $('#ctrl-loop').dataset.mode = repeatMode || 0;
}

/** Draw the strip that phones show above the bottom bar. */
function renderMiniPlayer() {
  const { active, currentTrack, paused } = state.playerState;
  $('#mini-player').hidden = !active || !currentTrack;
  if (!active || !currentTrack) return;

  const { title, artist, thumbnail } = currentTrack;
  $('#mini-title').textContent = title || 'Unknown';
  $('#mini-artist').textContent = artist || 'Unknown';
  if (thumbnail) $('#mini-thumbnail').src = thumbnail;
  $('#mini-thumbnail').hidden = !thumbnail;
  $('#mini-placeholder').hidden = Boolean(thumbnail);
  $('#mini-playpause').textContent = paused ? '▶' : '⏸';
}

/** Set both the fill bar and the floating thumb to `pct` (0-100). */
function setScrubberPct(pct) {
  const clamp = Math.max(0, Math.min(100, pct));
  $('#np-progress-bar').style.width = `${clamp}%`;
  $('#np-scrubber-thumb').style.left = `${clamp}%`;
  scrubber.setAttribute('aria-valuenow', Math.round(clamp));
}

/** Draw the playback position, unless the user is dragging the bar. */
function paintProgress() {
  if (state.scrubberDragging) return;
  const { isLive, progress } = state.playerState;
  const current = progress?.current || 0;
  setScrubberPct(progress?.total && !isLive ? (current / progress.total) * 100 : 0);
  $('#np-current-time').textContent = formatMs(current);
}

/** Send a player command for the current server. Resolves to false after showing a failure. */
async function command(action, body = {}) {
  const guildId = state.currentGuildId;
  if (!guildId) return false;
  try {
    await request(`/api/player/${action}`, { method: 'POST', body: { guild: guildId, ...body } });
    return guildId === state.currentGuildId;
  } catch (err) {
    showError(err);
    if (guildId === state.currentGuildId) {
      renderNowPlaying(); // undo what the control shows
      fetchPlayerState();
    }
    return false;
  }
}

/** Seek, then show the new position. */
async function seekTo(ms) {
  if (!canSeek(state.playerState)) return;
  const { url } = state.playerState.currentTrack;
  const position = Math.round(Math.max(0, Math.min(ms, state.playerState.progress.total)));
  if (!(await command('seek', { position }))) return;
  const { progress, currentTrack } = state.playerState;
  if (!progress || currentTrack?.url !== url) return; // the track ended meanwhile
  setPlayerState({ ...state.playerState, progress: { ...progress, current: position } });
}

/** Draw the position now and, unless paused, every second from here on. */
function startProgressTracking() {
  stopProgressTracking();
  paintProgress();
  const { paused, progress } = state.playerState;
  if (paused || !progress) return;

  const from = { ...progress };
  const startedAt = Date.now();
  state.progressInterval = setInterval(() => {
    progress.current = positionAfter(from, Date.now() - startedAt);
    paintProgress();
  }, 1000);
}

function stopProgressTracking() {
  clearInterval(state.progressInterval);
  state.progressInterval = null;
}

// ─── Scrubber click / drag ───
// Sideways drags on the bar are ours; up and down still scrolls the page
scrubber.style.touchAction = 'pan-y';

/** Stop dragging without seeking, and go back to the real position. */
function cancelDrag() {
  if (!state.scrubberDragging) return;
  endDrag();
  paintProgress();
}

function endDrag() {
  state.scrubberDragging = false;
  scrubber.classList.remove('dragging');
}

const fractionFrom = (e) => fractionAlong(e.clientX, scrubber.getBoundingClientRect());

function drawDrag(e) {
  const fraction = fractionFrom(e);
  setScrubberPct(fraction * 100);
  $('#np-current-time').textContent = formatMs(fraction * state.playerState.progress.total);
}

scrubber.addEventListener('pointerdown', (e) => {
  if (!e.isPrimary || e.button !== 0 || !canSeek(state.playerState)) return;
  state.scrubberDragging = true;
  scrubber.classList.add('dragging');
  scrubber.setPointerCapture(e.pointerId); // keeps the drag when the finger leaves the bar
  drawDrag(e);
});
scrubber.addEventListener('mousedown', (e) => e.preventDefault()); // no focus or text selection
scrubber.addEventListener('pointermove', (e) => {
  if (state.scrubberDragging && e.isPrimary) drawDrag(e);
});
scrubber.addEventListener('pointerup', (e) => {
  if (!state.scrubberDragging || !e.isPrimary) return;
  endDrag();
  seekTo(fractionFrom(e) * state.playerState.progress.total);
});
scrubber.addEventListener('pointercancel', cancelDrag);
scrubber.addEventListener('lostpointercapture', cancelDrag);

// Keyboard left/right (5 s) while the scrubber is focused
scrubber.addEventListener('keydown', (e) => {
  const step = 5000;
  const total = state.playerState.progress?.total || 0;
  const cur = state.playerState.progress?.current || 0;
  if (e.key === 'ArrowRight') seekTo(cur + step);
  else if (e.key === 'ArrowLeft') seekTo(cur - step);
  else if (e.key === 'Home') seekTo(0);
  else if (e.key === 'End') seekTo(total);
  else return;
  e.preventDefault();
});

// ─── Transport controls ───
let lastPauseCommand = 0;
async function togglePause() {
  const action = state.playerState.paused ? 'resume' : 'pause';
  const thisCommand = ++lastPauseCommand;
  const done = await command(action);
  // A later press decides what the button shows
  if (!done || thisCommand !== lastPauseCommand || !state.playerState.active) return;
  setPlayerState({ ...state.playerState, paused: action === 'pause' });
  if (action === 'resume') fetchPlayerState();
}
$('#ctrl-playpause').addEventListener('click', togglePause);
$('#mini-playpause').addEventListener('click', togglePause);

$('#ctrl-skip').addEventListener('click', () => command('skip'));

$('#ctrl-stop').addEventListener('click', async () => {
  if (await command('stop')) applyPlayerState({ active: false });
});

const SEEK_STEP_MS = 10_000;
$('#ctrl-rewind').addEventListener('click', () => {
  seekTo((state.playerState.progress?.current || 0) - SEEK_STEP_MS);
});
$('#ctrl-forward').addEventListener('click', () => {
  seekTo((state.playerState.progress?.current || 0) + SEEK_STEP_MS);
});

$('#ctrl-loop').addEventListener('click', async () => {
  const next = (parseInt($('#ctrl-loop').dataset.mode || '0') + 1) % 3; // 0 off, 1 track, 2 queue
  if (await command('loop', { mode: next })) {
    setPlayerState({ ...state.playerState, repeatMode: next });
  }
});

$('#ctrl-volume').addEventListener('input', (e) => {
  $('#volume-label').textContent = `${e.target.value}%`;
});
$('#ctrl-volume').addEventListener('change', async (e) => {
  const volume = parseInt(e.target.value);
  if (await command('volume', { volume })) setPlayerState({ ...state.playerState, volume });
});
