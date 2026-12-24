const cards = require("../../core/cards");
const icons = require("../../utils/icons");

/**
 * Emitted when DisTube hits an error while playing.
 * DisTube v5 signature: (error, queue, song). In v4 it was (channel, error).
 * @param {BotClient} client
 * @param {Error} error
 * @param {Queue} queue
 * @param {Song} [song]
 */
module.exports = async (client, error, queue, song) => {
  console.error(`[DisTube] Error in guild ${queue?.id ?? "unknown"}:`, error);

  const card = cards.card({
    colour: cards.COLOURS.coral,
    parts: [
      `### ${icons.text("dot_coral")} Error occured`,
      `${song?.name ? `**${song.name}**\n` : ""}${String(error?.message ?? error).slice(0, 3500)}`,
    ],
  });

  await queue?.textChannel?.send(cards.payload(card)).catch(() => {});
};
