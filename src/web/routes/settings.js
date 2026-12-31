import { Router } from 'express';
import { getGuildSettings, updateGuildSettings, SETTING_RANGES } from '../../db/database.js';

/**
 * Explain why settings cannot be saved, or return null when they are fine.
 * @param {object} updates
 * @param {import('discord.js').Guild} guild
 */
function findProblem(updates, guild) {
  const fields = Object.entries(updates);
  if (!fields.length) return 'No settings given';

  for (const [field, value] of fields) {
    if (field === 'dj_role_id') {
      if (value !== null && !guild.roles.cache.has(value)) {
        return 'dj_role_id must be a role of this server, or null';
      }
      continue;
    }
    if (!Object.hasOwn(SETTING_RANGES, field)) return `Unknown setting: ${field}`;

    const { min, max } = SETTING_RANGES[field];
    // The threshold is a fraction, the others are whole numbers.
    const whole = field !== 'vote_threshold';
    const isNumber = whole ? Number.isInteger(value) : typeof value === 'number';
    if (!isNumber || value < min || value > max) {
      return `${field} must be a ${whole ? 'whole ' : ''}number from ${min} to ${max}`;
    }
  }
  return null;
}

/**
 * Guild settings routes.
 * @param {import('discord.js').Client} client
 */
export function settingsRoutes(client) {
  const router = Router();

  // GET /api/settings?guild=<id>
  router.get('/', (req, res) => {
    const guildId = req.query.guild;
    if (!guildId) return res.status(400).json({ error: 'guild query param required' });

    const guild = client.guilds.cache.get(guildId);
    if (!guild) return res.status(404).json({ error: 'Guild not found' });

    const settings = getGuildSettings(guildId);

    // Also get guild roles for the DJ role picker
    const roles = guild.roles.cache
      .filter((r) => r.name !== '@everyone')
      .map((r) => ({ id: r.id, name: r.name, color: r.hexColor }))
      .sort((a, b) => a.name.localeCompare(b.name));

    res.json({ settings, roles });
  });

  // POST /api/settings — update { guild, dj_role_id?, vote_threshold?, auto_leave_s?, default_volume? }
  router.post('/', (req, res) => {
    const { guild: guildId, ...updates } = req.body ?? {};
    if (!guildId) return res.status(400).json({ error: 'guild required' });

    const guild = client.guilds.cache.get(guildId);
    if (!guild) return res.status(404).json({ error: 'Guild not found' });

    const problem = findProblem(updates, guild);
    if (problem) return res.status(400).json({ error: problem });

    const updated = updateGuildSettings(guildId, updates);
    res.json(updated);
  });

  return router;
}
