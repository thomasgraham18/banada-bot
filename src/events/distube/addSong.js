const announce = require("../../utils/announce");
const player = require("../../utils/player");
const { message } = require("../../features/music/reply");

/**
 * Emitted when a song is added to the queue.
 * @param {BotClient} client
 * @param {Queue} queue
 * @param {Song} song
 */
module.exports = async (client, queue, song) => {
  const card = message(
    "add",
    "queue_mint",
    `**Queued • [${song.name}](${song.url})** \`${song.formattedDuration}\` • ${song.user ?? ""}`,
    { thumbnail: song.thumbnail }
  );

  await announce(queue, song, card);

  // Update the "up next" list on the player panel.
  player.refresh(client, queue.id);
};
