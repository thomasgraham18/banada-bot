const announce = require("../../utils/announce");
const player = require("../../utils/player");
const { message } = require("../../features/music/reply");

/**
 * Emitted when a playlist is added to the queue.
 * @param {BotClient} client
 * @param {Queue} queue
 * @param {Playlist} playlist
 */
module.exports = async (client, queue, playlist) => {
  const title = playlist.url
    ? `[${playlist.name}](${playlist.url})`
    : playlist.name;

  const card = message(
    "add",
    "queue_mint",
    `**Queued • ${title}** \`${playlist.formattedDuration}\` (${playlist.songs.length} tracks) • ${playlist.user ?? ""}`,
    { thumbnail: playlist.thumbnail }
  );

  await announce(queue, playlist, card);

  // Update the "up next" list on the player panel.
  player.refresh(client, queue.id);
};
