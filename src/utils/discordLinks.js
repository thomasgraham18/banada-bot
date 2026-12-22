// The bot downloads these itself, from the owner's PC, so only Discord's own
// image hosts are allowed.
const DISCORD_IMAGE_HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);

function isDiscordImageLink(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && DISCORD_IMAGE_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

module.exports = { isDiscordImageLink };
