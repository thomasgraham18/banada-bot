/**
 * May a message from `source` be copied into `destination` (starboard, pin
 * archive)? Only when everyone who can read the copy could read the original.
 */
const { ChannelType, PermissionFlagsBits: P } = require("discord.js");
const config = require("./config");

const VOICE = new Set([ChannelType.GuildVoice, ChannelType.GuildStageVoice]);
// Roles that take access away as a punishment; they aren't an audience.
const PUNISHED = ["JAIL_ROLE", "MUTED_ROLE", "IMUTED_ROLE", "RMUTED_ROLE"];

/** Can `who` (a role, member or id) read the messages in `channel`? null when unknown. */
function reads(channel, who) {
  const permissions = channel.permissionsFor(who);
  if (!permissions) return null;
  // Voice chat can only be read by those who can connect.
  const voice = VOICE.has(channel.type) || VOICE.has(channel.parent?.type);
  return [P.ViewChannel, P.ReadMessageHistory, ...(voice ? [P.Connect] : [])].every((flag) => permissions.has(flag));
}

function canRepost(source, destination) {
  if (source.id === destination.id) return true;
  // A private thread's members are chosen one by one; nowhere else has the same audience.
  if (source.type === ChannelType.PrivateThread) return false;
  const { guild } = source;
  const punished = new Set(PUNISHED.map((key) => config.get(guild.id, config.KEYS[key])));
  for (const role of guild.roles.cache.values()) {
    if (role.tags?.botId || punished.has(role.id)) continue;
    if (reads(destination, role) && !reads(source, role)) return false;
  }
  // People let into the destination, or kept out of the source, one by one.
  const open = reads(destination, guild.roles.everyone);
  const overwrites = (channel) => (channel.isThread?.() ? channel.parent : channel)?.permissionOverwrites?.cache?.values() ?? [];
  for (const overwrite of [...overwrites(destination), ...overwrites(source)]) {
    if (overwrite.type !== 1 || overwrite.id === guild.members.me?.id) continue;
    // A member who isn't cached can't be worked out: assume an open destination includes them.
    const inDestination = reads(destination, overwrite.id) ?? (open || overwrite.allow?.has(P.ViewChannel));
    const inSource = reads(source, overwrite.id) ?? !overwrite.deny?.has(P.ViewChannel);
    if (inDestination && !inSource) return false;
  }
  return true;
}

module.exports = { canRepost };
