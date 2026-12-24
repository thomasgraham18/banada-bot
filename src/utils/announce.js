const cards = require("../core/cards");

/**
 * Shows a card for something that was just queued.
 *
 * The play commands pass `metadata: { interaction }` to distube.play(), so the
 * "Searching..." reply can be edited into the result. If that is not possible
 * (no interaction, or its 15 minute token expired) the card is sent to the
 * queue's text channel instead.
 *
 * @param {Queue} queue
 * @param {{ metadata?: { interaction?: import("discord.js").ChatInputCommandInteraction } }} item Song or Playlist
 * @param {object} message a cards.payload()
 */
module.exports = async function announce(queue, item, message) {
  const interaction = item.metadata?.interaction;

  if (interaction) {
    try {
      // The "Searching..." text has to go: a card can't have any beside it.
      await interaction.editReply(cards.asEdit(message));
      return;
    } catch {
      // Fall through to a normal channel message.
    }
  }

  await queue.textChannel?.send(message).catch(() => {});
};
