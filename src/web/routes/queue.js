import { Router } from 'express';
import { getGuildQueue, serializeQueue } from '../helpers.js';

/** Turn a position counted from 1 into an index, or null unless it is a whole number in range. */
function toIndex(position, queue) {
  if (!/^\d+$/.test(String(position))) return null;
  const index = Number(position) - 1;
  return index >= 0 && index < queue.tracks.size ? index : null;
}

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

  // DELETE /api/queue/:position?guild=<id> — remove track at position
  router.delete('/:position', (req, res) => {
    const guildId = req.query.guild;
    const queue = getGuildQueue(client, guildId);
    if (!queue) return res.status(404).json({ error: 'No active queue' });

    const index = toIndex(req.params.position, queue);
    if (index === null) return res.status(400).json({ error: 'Invalid position' });

    // Not queue.removeTrack(): it removes the first copy of a track queued twice.
    queue.tracks.store.splice(index, 1);
    emitQueueUpdate(guildId, queue);
    res.json({ success: true });
  });

  // POST /api/queue/shuffle?guild=<id>
  router.post('/shuffle', (req, res) => {
    const guildId = req.body?.guild || req.query.guild;
    if (!guildId) return res.status(400).json({ error: 'guild required' });

    const queue = getGuildQueue(client, guildId);
    if (!queue) return res.status(404).json({ error: 'No active queue' });

    queue.tracks.shuffle();
    emitQueueUpdate(guildId, queue);
    res.json({ success: true });
  });

  // POST /api/queue/move — move one track { guild, from, to }, the others keep their order
  router.post('/move', (req, res) => {
    const { guild: guildId, from, to } = req.body ?? {};
    if (!guildId) return res.status(400).json({ error: 'guild required' });

    const queue = getGuildQueue(client, guildId);
    if (!queue) return res.status(404).json({ error: 'No active queue' });

    const sourceIndex = toIndex(from, queue);
    const targetIndex = toIndex(to, queue);
    if (sourceIndex === null || targetIndex === null) {
      return res.status(400).json({ error: 'Invalid positions' });
    }

    // Not queue.moveTrack(), for the same reason.
    const { store } = queue.tracks;
    store.splice(targetIndex, 0, ...store.splice(sourceIndex, 1));
    emitQueueUpdate(guildId, queue);
    res.json({ success: true });
  });

  function emitQueueUpdate(guildId, queue) {
    client.io.to(`guild:${guildId}`).emit('queueUpdate', { guildId, queue: serializeQueue(queue) });
  }

  return router;
}
