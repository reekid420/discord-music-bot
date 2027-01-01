import { Router } from 'express';
import { getGuildQueue, serializeQueue } from '../helpers.js';

/** Turn a position counted from 1 into an index, or null unless it is a whole number in range. */
function toIndex(position, queue) {
  if (!/^\d+$/.test(String(position))) return null;
  const index = Number(position) - 1;
  return index >= 0 && index < queue.tracks.size ? index : null;
}

/** The page that asked was looking at an older queue. */
const QUEUE_CHANGED = { error: 'The queue has just changed. Please try again.' };

/**
 * Queue management routes.
 * @param {import('discord.js').Client} client
 */
export function queueRoutes(client) {
  const router = Router();

  // GET /api/queue?guild=<id> — full queue
  router.get('/', (req, res) => {
    const guildId = req.query.guild;
    if (!guildId) return res.status(400).json({ error: 'guild query param required' });

    const queue = getGuildQueue(client, guildId);
    if (!queue) return res.json({ tracks: [] });

    res.json({ tracks: serializeQueue(queue) });
  });

  // DELETE /api/queue/:position?guild=<id>&id=<track id> — remove track at position.
  // With `id`, only if that track is still there.
  router.delete('/:position', (req, res) => {
    const guildId = req.query.guild;
    const queue = getGuildQueue(client, guildId);
    if (!queue) return res.status(404).json({ error: 'No active queue' });

    const index = toIndex(req.params.position, queue);
    if (index === null) return res.status(400).json({ error: 'Invalid position' });

    const { store } = queue.tracks;
    if (req.query.id !== undefined && store[index].id !== req.query.id) {
      return res.status(409).json(QUEUE_CHANGED);
    }

    // Not queue.removeTrack(): it removes the first copy of a track queued twice.
    store.splice(index, 1);
    queueEdited(guildId, queue);
    res.json({ success: true });
  });

  // POST /api/queue/shuffle?guild=<id>
  router.post('/shuffle', (req, res) => {
    const guildId = req.body?.guild || req.query.guild;
    if (!guildId) return res.status(400).json({ error: 'guild required' });

    const queue = getGuildQueue(client, guildId);
    if (!queue) return res.status(404).json({ error: 'No active queue' });

    queue.tracks.shuffle();
    queueEdited(guildId, queue);
    res.json({ success: true });
  });

  // POST /api/queue/move — move one track { guild, from, to, id, toId }, the others keep
  // their order. `id` and `toId` are the tracks the page saw at `from` and `to`.
  router.post('/move', (req, res) => {
    const { guild: guildId, from, to, id, toId } = req.body ?? {};
    if (!guildId) return res.status(400).json({ error: 'guild required' });
    if (!id || !toId) return res.status(400).json({ error: 'id and toId required' });

    const queue = getGuildQueue(client, guildId);
    if (!queue) return res.status(404).json({ error: 'No active queue' });

    const sourceIndex = toIndex(from, queue);
    const targetIndex = toIndex(to, queue);
    if (sourceIndex === null || targetIndex === null) {
      return res.status(400).json({ error: 'Invalid positions' });
    }

    const { store } = queue.tracks;
    if (store[sourceIndex].id !== id || store[targetIndex].id !== toId) {
      return res.status(409).json(QUEUE_CHANGED);
    }

    // Not queue.moveTrack(), for the same reason.
    store.splice(targetIndex, 0, ...store.splice(sourceIndex, 1));
    queueEdited(guildId, queue);
    res.json({ success: true });
  });

  /** Let the bot save the new order and prepare the next track, then tell every page. */
  function queueEdited(guildId, queue) {
    client.emit('playerQueueEdited', queue);
    client.io.to(`guild:${guildId}`).emit('queueUpdate', { guildId, queue: serializeQueue(queue) });
  }

  return router;
}
