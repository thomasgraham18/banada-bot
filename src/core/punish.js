/**
 * Minimal punishment service, shared by filters, honeypots, no-self-react and
 * later the moderation commands.
 *
 *   await punish(member, "timeout", { reason: "Spam", duration: 600_000, moderator, message })
 *
 * Kinds: delete, warn, timeout, mute, imute, rmute, jail, kick, ban, softban
 *  and the reversals: untimeout, unmute, unimute, unrmute, unjail, unban.
 *
 * Each call (except plain "delete") opens a numbered case, sends the /invoke
 * DM / channel message, logs to the modlog channel, and for timed
 * mute/jail schedules the reversal. Returns { ok, case, error }; it never
 * throws for Discord-side failures, because listeners call it.
 */
const db = require("./db");
const config = require("./config");
const scheduler = require("./scheduler");
const script = require("./script");
const { logAction } = require("./log");
const { formatDuration } = require("./parse");
const { botCanManageRole, addRoles, DANGEROUS } = require("./guard");

const { KEYS } = config;
const MAX_TIMEOUT_MS = 28 * 86400e3;
const DEFAULT_TIMEOUT_MS = 10 * 60e3;
// A reversal that fails (Discord down, role setting broken) is tried again,
// at most an hour apart, for a week.
const MAX_RETRY_DELAY_MS = 60 * 60e3;
const GIVE_UP_AFTER_MS = 7 * 86400e3;
const UNKNOWN_MEMBER = 10007;
const UNKNOWN_USER = 10013;
const UNKNOWN_BAN = 10026;

const ROLE_KINDS = { mute: KEYS.MUTED_ROLE, imute: KEYS.IMUTED_ROLE, rmute: KEYS.RMUTED_ROLE };
const REVERSALS = { mute: "unmute", imute: "unimute", rmute: "unrmute", jail: "unjail", timeout: "untimeout", ban: "unban" };
const KINDS = ["delete", "warn", "timeout", "mute", "imute", "rmute", "jail", "kick", "ban", "softban",
  "untimeout", "unmute", "unimute", "unrmute", "unjail", "unban"];
const COLOURS = { warn: 0xfaa61a, timeout: 0xe67e22, kick: 0xe67e22, ban: 0xed4245, softban: 0xed4245, jail: 0x992d22 };

function openCase(guildId, userId, moderatorId, action, reason, durationMs) {
  return db.transaction(() => {
    const next = (db.get("SELECT MAX(case_id) AS n FROM cases WHERE guild_id = ?", guildId)?.n ?? 0) + 1;
    db.run(
      "INSERT INTO cases (guild_id, case_id, user_id, moderator_id, action, reason, duration_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      guildId, next, userId, moderatorId, action, reason, durationMs, Date.now()
    );
    return next;
  });
}

/** The /invoke message for a punishment, or null. */
const invokeScript = (guildId, punishment, target) =>
  db.get("SELECT script FROM invoke_messages WHERE guild_id = ? AND punishment = ? AND target = ?", guildId, punishment, target)?.script ?? null;

async function sendInvoke(guild, user, kind, vars, channel) {
  const ctx = (member) => ({ member, user, guild, vars });
  const dm = invokeScript(guild.id, kind, "dm");
  if (dm) await user.send(script.render(dm, ctx(null))).catch(() => {});
  const inChannel = invokeScript(guild.id, kind, "channel");
  if (inChannel && channel?.isTextBased()) await channel.send(script.render(inChannel, { ...ctx(null), channel })).catch(() => {});
}

async function applyRole(member, key, add) {
  const role = usableRole(member.guild, key);
  // Both return the member with the change applied; member.roles.cache itself lags behind.
  if (add) return member.roles.add(role, "Punishment");
  return member.roles.remove(role, "Punishment reversed");
}

/** The configured role for `key`, or an error saying why it can't be used. */
function usableRole(guild, key) {
  const roleId = config.get(guild.id, key);
  const role = roleId && guild.roles.cache.get(roleId);
  if (!role) throw new Error(`no ${key.replace(/_/g, " ")} is set (see /settings)`);
  if (!botCanManageRole(guild, role)) throw new Error(`I can't manage ${role.name}`);
  return role;
}

const savedRoles = (guildId, userId) => {
  const row = db.get("SELECT role_ids FROM jail_saved_roles WHERE guild_id = ? AND user_id = ?", guildId, userId);
  return row ? JSON.parse(row.role_ids) : [];
};

/** A mute lifted during a jail must not come back when the jail ends. */
function forgetSavedRole(guildId, userId, roleId) {
  const saved = savedRoles(guildId, userId);
  if (saved.includes(roleId))
    db.run("UPDATE jail_saved_roles SET role_ids = ? WHERE guild_id = ? AND user_id = ?", JSON.stringify(saved.filter((id) => id !== roleId)), guildId, userId);
}

async function jail(member, add) {
  const guild = member.guild;
  if (add) {
    // Check the jail role first: stripping roles and then failing would leave them with nothing.
    const jailRole = usableRole(guild, KEYS.JAIL_ROLE);
    if (config.get(guild.id, KEYS.JAIL_STRIP_ROLES, false)) {
      const removable = member.roles.cache.filter((r) => r.id !== guild.id && botCanManageRole(guild, r) && r.id !== jailRole.id);
      // Jailing someone twice must add to what's saved, never replace it.
      let saved = savedRoles(guild.id, member.id);
      // Roles back but no jail role means staff released them by hand. Don't let
      // that old list hand back moderator powers they may have lost since.
      if (removable.size && !member.roles.cache.has(jailRole.id))
        saved = saved.filter((id) => !DANGEROUS.some((flag) => guild.roles.cache.get(id)?.permissions?.has(flag)));
      const keep = new Set([...saved, ...removable.keys()]);
      db.run("INSERT OR REPLACE INTO jail_saved_roles (guild_id, user_id, role_ids) VALUES (?, ?, ?)", guild.id, member.id, JSON.stringify([...keep]));
      await member.roles.remove([...removable.keys()], "Jailed").catch(() => {});
    }
    await applyRole(member, KEYS.JAIL_ROLE, true);
    const channelId = config.get(guild.id, KEYS.JAIL_CHANNEL);
    const message = config.get(guild.id, KEYS.JAIL_MESSAGE);
    const channel = channelId && guild.channels.cache.get(channelId);
    if (channel && message) await script.send(channel, message, { member, guild }).catch(() => {});
  } else {
    const released = await applyRole(member, KEYS.JAIL_ROLE, false);
    const ids = savedRoles(guild.id, member.id).filter((id) => botCanManageRole(guild, guild.roles.cache.get(id)));
    // Keep the saved list if this fails, so unjailing can be tried again.
    await addRoles(released, ids, "Unjailed");
    db.run("DELETE FROM jail_saved_roles WHERE guild_id = ? AND user_id = ?", guild.id, member.id);
  }
}

/**
 * @param {import("discord.js").GuildMember | { guild, user }} target  a member, or { guild, user } for unban
 * @param {string} kind
 * @param {{ reason?: string, duration?: number, moderator?: import("discord.js").User, message?: import("discord.js").Message, channel?: import("discord.js").TextBasedChannel, silent?: boolean }} [options]
 */
async function punish(target, kind, options = {}) {
  if (!KINDS.includes(kind)) throw new Error(`Unknown punishment "${kind}"`);
  const guild = target.guild;
  const user = target.user;
  const member = target.roles ? target : null;
  const reason = (options.reason ?? "No reason given").slice(0, 400);
  const moderator = options.moderator ?? guild.client.user;
  const channel = options.channel ?? options.message?.channel;
  let duration = options.duration ?? null;

  if (options.message?.deletable) await options.message.delete().catch(() => {});
  if (kind === "delete") return { ok: true, case: null };

  try {
    switch (kind) {
      case "warn":
        break;
      case "timeout":
        duration = Math.min(duration ?? DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS);
        if (!member?.moderatable) throw new Error("I can't time out that member");
        await member.timeout(duration, reason);
        break;
      case "untimeout":
        if (!member?.moderatable) throw new Error("I can't remove that member's timeout");
        await member.timeout(null, reason);
        break;
      case "mute": case "imute": case "rmute":
        await applyRole(member, ROLE_KINDS[kind], true);
        break;
      case "unmute": case "unimute": case "unrmute":
        await applyRole(member, ROLE_KINDS[kind.slice(2)], false);
        forgetSavedRole(guild.id, user.id, config.get(guild.id, ROLE_KINDS[kind.slice(2)]));
        break;
      case "jail":
        await jail(member, true);
        break;
      case "unjail":
        await jail(member, false);
        break;
      case "kick":
        if (!member?.kickable) throw new Error("I can't kick that member");
        await member.kick(reason);
        break;
      case "ban": case "softban":
        if (member && !member.bannable) throw new Error("I can't ban that member");
        await guild.members.ban(user, { reason, deleteMessageSeconds: kind === "softban" ? 86400 : 0 });
        if (kind === "softban") await guild.members.unban(user, "Softban").catch(() => {});
        break;
      case "unban":
        await guild.members.unban(user, reason);
        break;
    }
  } catch (err) {
    console.warn(`[punish] ${kind} ${user.tag} in ${guild.name}: ${err.message}`);
    return { ok: false, case: null, error: err.message, code: err.code };
  }

  // Timed role punishments / bans reverse themselves through the scheduler.
  const reversal = REVERSALS[kind];
  if (reversal && kind !== "timeout") {
    const key = `${guild.id}:${user.id}:${kind}`;
    if (duration) scheduler.schedule("core:unpunish", Date.now() + duration, { guildId: guild.id, userId: user.id, kind: reversal }, { guildId: guild.id, key });
    // Permanent now: an older timed one must not end it.
    else scheduler.cancel("core:unpunish", key);
  }
  if (kind.startsWith("un")) scheduler.cancel("core:unpunish", `${guild.id}:${user.id}:${kind.replace(/^un/, "")}`);

  const caseId = openCase(guild.id, user.id, moderator.id, kind, reason, duration);
  const vars = {
    moderator: `<@${moderator.id}>`, "moderator.name": moderator.username, reason,
    duration: duration ? formatDuration(duration) : "permanent", case: caseId, punishment: kind,
  };
  if (!options.silent) await sendInvoke(guild, user, kind, vars, channel);

  await logAction(guild, "punishment", {
    title: `Case #${caseId} • ${kind}`,
    colour: COLOURS[kind],
    user,
    fields: [
      { name: "Member", value: `<@${user.id}>` },
      { name: "Moderator", value: `<@${moderator.id}>` },
      ...(duration ? [{ name: "Duration", value: formatDuration(duration) }] : []),
      { name: "Reason", value: reason, inline: false },
    ],
  });
  return { ok: true, case: caseId };
}

/** Reverses an expired punishment. Throws when it should be tried again. */
async function expire(client, { guildId, userId, kind }) {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) throw new Error("the server is not available");
  let target;
  try {
    target = kind === "unban"
      ? { guild, user: await client.users.fetch(userId) }
      : await guild.members.fetch(userId);
  } catch (err) {
    if (err.code === UNKNOWN_MEMBER || err.code === UNKNOWN_USER) return; // they left, or the account is gone
    throw err;
  }
  const result = await punish(target, kind, { reason: kind === "unban" ? "Temporary ban expired" : "Punishment expired" });
  if (!result.ok && result.code !== UNKNOWN_BAN) throw new Error(result.error);
}

scheduler.define("core:unpunish", async (job, client) => {
  try {
    await expire(client, job.payload);
  } catch (err) {
    const { kind, userId, tries = 0 } = job.payload;
    const failingSince = job.payload.failingSince ?? Date.now();
    if (Date.now() - failingSince > GIVE_UP_AFTER_MS) {
      console.error(`[punish] giving up on ${kind} for ${userId}: ${err.message}`);
      return;
    }
    console.warn(`[punish] ${kind} for ${userId} failed, will retry: ${err.message}`);
    Object.assign(job.payload, { tries: tries + 1, failingSince });
    return Date.now() + Math.min(30_000 * 2 ** Math.min(tries + 1, 10), MAX_RETRY_DELAY_MS);
  }
});

module.exports = { punish, KINDS, invokeScript };
