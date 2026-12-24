const { message } = require("../../features/music/reply");

/**
 * Emitted when autoplay is on but no related song could be found
 * (for example after a SoundCloud or Spotify-only track).
 * @param {BotClient} client
 * @param {Queue} queue
 */
module.exports = async (client, queue) => {
  const card = message("order", "autoplay_violet", "**Autoplay couldn't find a related song.**");

  await queue.textChannel?.send(card).catch(() => {});
};
