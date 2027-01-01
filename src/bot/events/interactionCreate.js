import { MessageFlags } from 'discord.js';
import { handleSongMenu, isSongMenu } from '../utils/songMenu.js';

export const name = 'interactionCreate';
export const once = false;

/** For the log */
const nameOf = ({ commandName }) => (commandName ? `/${commandName}` : 'a song menu');

/**
 * Send an error reply. The interaction may have expired by now, so a failure is
 * logged and never thrown.
 */
async function sendErrorReply(interaction, content) {
  const reply = { content, flags: MessageFlags.Ephemeral };
  try {
    if (interaction.replied || interaction.deferred) await interaction.followUp(reply);
    else await interaction.reply(reply);
  } catch (err) {
    console.error(
      `[Interaction] Could not reply to ${nameOf(interaction)}: ${err?.code ?? err?.name}`
    );
  }
}

export async function execute(interaction) {
  if (isSongMenu(interaction)) {
    try {
      await handleSongMenu(interaction);
    } catch (error) {
      console.error('[Interaction] Error in a song menu:', error?.stack ?? error);
      await sendErrorReply(interaction, '❌ Something went wrong with that menu. Use /play again.');
    }
    return;
  }
  if (!interaction.isChatInputCommand()) return;

  const command = interaction.client.commands.get(interaction.commandName);
  if (!command) {
    console.warn(`[Interaction] Unknown command: ${interaction.commandName}`);
    await sendErrorReply(interaction, '❌ Unknown command.');
    return;
  }

  try {
    await command.execute(interaction);
  } catch (error) {
    console.error(
      `[Interaction] Error executing /${interaction.commandName}:`,
      error?.stack ?? error
    );
    await sendErrorReply(interaction, '❌ Something went wrong executing that command.');
  }
}
