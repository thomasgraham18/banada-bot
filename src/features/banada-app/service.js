/**
 * The link between the Banada app (github.com/thomasgraham18/banada-app) and
 * this bot. Banada Admin, running on the same PC, calls the web panel's
 * /api/banada/* routes (web/server.js) to:
 *
 *   announce  post "pack updated" to the updates channel when it publishes
 *   hatch     welcome a friend's new buddy in the updates channel
 *   buddy     say there that a buddy grew up or achieved something
 *   alert     DM the bot owner (OWNER_ID) when a friend sends a report or an install fails
 *   status    tell the bot how the Minecraft server is doing, for /server
 *   member    ask whether a Discord user is in the owner's server, and with which
 *             roles (Banada's sign-in)
 *   roles     list that server's roles, so the owner can pick one in Banada Admin
 *   play      a friend pressed "Play in voice": join their voice channel and play it
 *
 * Saved in data/banada-app.json: the updates channel and ping role (set with
 * /banada-updates), the link token, and the last server status.
 */
const { ChannelType, EmbedBuilder, PermissionsBitField, escapeMarkdown } = require("discord.js");
const { randomBytes } = require("crypto");
const store = require("../../utils/store");
const features = require("../../handlers/features");
const cards = require("../../core/cards");
const icons = require("../../utils/icons");
// What each species calls its four ages, youngest first.
const STAGES = require("./stages.json");

const FILE = "banada-app";

// A status older than this means Banada Admin stopped telling us (closed, or the PC is off).
const STATUS_STALE_MS = 3 * 60 * 1000;
// At most this many DMs to the owner per hour, so a broken PC can't flood them.
const ALERTS_PER_HOUR = 20;

const SNOWFLAKE = /^\d{5,25}$/;

function load() {
  const saved = store.read(FILE, {});
  return saved && typeof saved === "object" ? saved : {};
}

function save(patch) {
  const next = { ...load(), ...patch };
  store.write(FILE, next);
  return next;
}

/** Text from a request: a trimmed string of at most `max` characters, or "". */
function text(value, max) {
  if (typeof value !== "string" && typeof value !== "number") return "";
  const s = String(value).replace(/\r\n/g, "\n").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/**
 * The token Banada Admin uses. BANADA_TOKEN (config.json or env) wins;
 * otherwise one is made once and kept in data/banada-app.json.
 */
function linkToken(config = {}) {
  const configured = process.env.BANADA_TOKEN || config.BANADA_TOKEN;
  if (configured) return String(configured);
  const saved = load();
  if (typeof saved.token === "string" && saved.token.length >= 24) return saved.token;
  return save({ token: randomBytes(24).toString("base64url") }).token;
}

// ---------------------------------------------------------------- settings

function settings() {
  const s = load();
  return {
    channelId: SNOWFLAKE.test(String(s.channelId ?? "")) ? String(s.channelId) : null,
    roleId: SNOWFLAKE.test(String(s.roleId ?? "")) ? String(s.roleId) : null,
  };
}

function setChannel(channelId, roleId) {
  return save({ channelId: channelId ?? null, roleId: roleId ?? null });
}

/**
 * The panel's version of /banada-updates (Banada Admin). The channel's server is
 * also the one whose members count for Banada sign-in, so this is for the panel
 * token only, never the link token. `channelId` empty turns the posts off.
 */
async function updateSettings(client, body) {
  const channelId = text(body?.channelId, 30);
  if (!channelId) {
    setChannel(null, null);
    return settings();
  }
  const channel = SNOWFLAKE.test(channelId) ? await client.channels.fetch(channelId).catch(() => null) : null;
  if (!channel || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type))
    throw new Error("Pick a text channel the bot can see.");
  const me = channel.guild.members.me ?? (await channel.guild.members.fetchMe());
  const needed = [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks];
  if (!channel.permissionsFor(me)?.has(needed))
    throw new Error(`I can't post in #${channel.name} (View Channel, Send Messages and Embed Links).`);
  const roleId = text(body?.roleId, 30);
  if (roleId && (roleId === channel.guild.id || !channel.guild.roles.cache.has(roleId)))
    throw new Error("Pick a role from the same server as the channel (not @everyone).");
  setChannel(channel.id, roleId || null);
  return settings();
}

// ---------------------------------------------------------------- announce

/** Checks a publish from Banada Admin. Throws a message the admin can show. */
function parseAnnouncement(body) {
  const pack = text(body?.pack, 100);
  if (!pack) throw new Error("pack is missing.");
  return {
    pack,
    version: text(body?.version, 40),
    notes: text(body?.notes, 3500),
    kind: ["mods", "files", "minecraft", "app"].includes(body?.kind) ? body.kind : "mods",
    game: text(body?.game, 100),
    test: body?.test === true,
  };
}

// The app itself offers its own update; a pack has an Update button.
const HOW_TO_GET = { app: "Open **Banada** and it offers the new version." };

function announcementCard(a, now = Date.now()) {
  const title = `${a.pack}${a.version ? ` ${a.version}` : ""} is out`;
  const footer = a.game && a.game !== a.pack ? `Banada · ${a.game}` : "Banada";
  return cards.card({
    colour: cards.COLOURS.violet,
    picture: "update.jpg",
    parts: [
      `## ${a.test ? `Test: ${title}` : title}`,
      // Leaves room for the title, footer and ping within Discord's text limit.
      a.notes && cards.cut(a.notes, 3500),
      a.notes && cards.SEPARATOR,
      HOW_TO_GET[a.kind] ?? "Open **Banada** and press **Update** to get it.",
      `-# ${footer} • ${cards.time(now)}`,
    ],
  });
}

/** The post for a publish: the card, with the ping role's mention above it. */
function announcementMessage(a, roleId) {
  const card = announcementCard(a);
  if (!roleId || a.test) return cards.payload(card);
  return {
    ...cards.payload(cards.text(`<@&${roleId}>`), card),
    allowedMentions: { parse: [], roles: [roleId] },
  };
}

/** The updates channel, or a message the admin can show. */
async function updatesChannel(client) {
  const { channelId } = settings();
  if (!channelId) throw new Error("No updates channel yet. Run /banada-updates in Discord first.");
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel?.isTextBased?.()) throw new Error("The updates channel is gone. Run /banada-updates again.");
  return channel;
}

async function announce(client, body) {
  const a = parseAnnouncement(body);
  const channel = await updatesChannel(client);
  const { channelId, roleId } = settings();
  const message = await channel.send(announcementMessage(a, roleId));
  return { ok: true, channel: channel.name ?? channelId, messageId: message.id };
}

// ---------------------------------------------------------------- new buddies

// The buddies' pictures, in the app's public repository ("fox-violet-amber.png").
const PICTURES = "https://raw.githubusercontent.com/thomasgraham18/banada-app/main/assets/buddies/3d/";

/** "species-glow-accent", or null for an older server that doesn't say (or nonsense). */
function pictureName(body) {
  const name = text(body?.picture, 60);
  return /^[a-z]+-[a-z]+-[a-z]+$/.test(name) ? name : null;
}

/** The buddy's picture, or null. */
function picture(body) {
  const name = pictureName(body);
  return name ? `${PICTURES}${name}.png` : null;
}

/** The card picture (in assets/cards) of this buddy at stage 1 to 4, or null. */
function stageArt(name, stage) {
  if (!name || !stage) return null;
  const [species, glow] = name.split("-");
  const file = `buddies/${species}-${glow}-${stage}.webp`;
  return cards.has(file) ? file : null;
}

/** The names of a buddy's four stages, or an empty list for an unknown animal. */
function stageNames(name) {
  const species = name?.split("-")[0];
  return species && Object.hasOwn(STAGES, species) ? STAGES[species] : [];
}

/** 1 to 4 for a stage's display name, or 0 for an unknown stage. An older server writes "Elder fox". */
function stageNumber(name, stage) {
  return stageNames(name).findIndex((known) => known.toLowerCase() === stage.toLowerCase()) + 1;
}

/** Checks a hatched buddy from Banada's site server. */
function parseHatch(body) {
  const buddy = text(body?.buddy, 40);
  const species = text(body?.species, 40);
  if (!buddy || !species) throw new Error("buddy or species is missing.");
  const count = Number(body?.count);
  return {
    buddy,
    species,
    friend: text(body?.friend, 40),
    color: text(body?.color, 20),
    aura: text(body?.aura, 40),
    picture: picture(body),
    art: pictureName(body),
    count: Number.isInteger(count) && count > 0 && count < 10000 ? count : 1,
  };
}

const HATCH_COLOUR = { cyan: 0x7ff0ff, mint: 0x5ef2c2, amber: 0xffb36b, violet: 0xb49cff };

/** A buddy's card: the big picture when there is one, else its small drawing beside the words. */
function buddyCard(b, { art, colour, title, body }) {
  return cards.card({
    colour: colour ?? HATCH_COLOUR[b.color] ?? 0x7ff0ff,
    picture: art,
    parts: [
      { text: [title, body].filter(Boolean).join("\n"), thumbnail: art ? null : b.picture },
      `-# Banada • ${cards.time()}`,
    ],
  });
}

/** "Sam just moved in, and a violet arctic fox followed them. Its name is Pixel. Its aura: Night curtain." */
function hatchCard(h) {
  const words = escapeMarkdown(`${h.color} ${h.species}`.trim());
  const article = /^[aeiou]/i.test(words) ? "an" : "a";
  const friend = h.friend ? escapeMarkdown(h.friend) : "A new friend";
  const igloo = h.count === 1 ? "It's the first buddy in the igloo." : `That makes ${h.count} buddies in the igloo.`;
  // Every buddy has one. An older server doesn't say.
  const aura = h.aura ? ` Its aura: **${escapeMarkdown(h.aura)}**.` : "";
  const what = `${friend} just moved in, and ${article} ${words} followed them. Its name is **${escapeMarkdown(h.buddy)}**.${aura} ${igloo}`;
  return buddyCard(h, { art: stageArt(h.art, 1), body: what });
}

async function hatch(client, body) {
  const h = parseHatch(body);
  const channel = await updatesChannel(client);
  // Pings nobody, whatever a name says.
  const message = await channel.send(cards.payload(hatchCard(h)));
  return { ok: true, messageId: message.id };
}

/** Checks news about a buddy: a stage it reached, achievements, or both. */
function parseBuddyNews(body) {
  const buddy = text(body?.buddy, 40);
  if (!buddy) throw new Error("buddy is missing.");
  const earned = (e) => ({ name: text(e?.name, 60), how: text(e?.how, 200) });
  const stage = earned(body?.stage);
  const achievements = (Array.isArray(body?.achievements) ? body.achievements : []).map(earned).filter((a) => a.name).slice(0, 20);
  if (!stage.name && !achievements.length) throw new Error("stage and achievements are missing.");
  return {
    buddy,
    species: text(body?.species, 40),
    friend: text(body?.friend, 40),
    color: text(body?.color, 20),
    picture: picture(body),
    art: pictureName(body),
    stage: stage.name ? stage : null,
    achievements,
  };
}

/** "Pixel grew up!" and "Sam's violet arctic fox earned an achievement." */
function buddyNewsCard(n) {
  const name = `**${escapeMarkdown(n.buddy)}**`;
  const kind = escapeMarkdown(`${n.color} ${n.species}`.trim()) || "buddy";
  const who = `${n.friend ? `${escapeMarkdown(n.friend)}'s` : "A friend's"} ${kind} ${name}`;
  const lines = [];
  const reached = n.stage ? stageNumber(n.art, n.stage.name) : 0;
  const stage = stageNames(n.art)[reached - 1] ?? n.stage?.name;
  if (n.stage) lines.push(`${who} is ${/^[aeiou]/i.test(stage) ? "an" : "a"} **${escapeMarkdown(stage)}** now. ${escapeMarkdown(n.stage.how)}`.trim());
  if (n.achievements.length) {
    const count = n.achievements.length === 1 ? "an achievement" : `${n.achievements.length} achievements`;
    lines.push(`${n.stage ? "It also" : who} earned ${count}:`);
    lines.push(...n.achievements.map((a) => `🏅 **${escapeMarkdown(a.name)}**${a.how ? ` · ${escapeMarkdown(a.how)}` : ""}`));
  }
  const body = lines.join("\n");
  // Achievements alone get the small drawing, not a big picture.
  if (!n.stage) return buddyCard(n, { body });
  return buddyCard(n, {
    art: stageArt(n.art, reached),
    colour: cards.COLOURS.amber,
    title: `### ${escapeMarkdown(n.buddy)} grew up!`,
    body,
  });
}

async function buddyNews(client, body) {
  const n = parseBuddyNews(body);
  const channel = await updatesChannel(client);
  const message = await channel.send(cards.payload(buddyNewsCard(n)));
  return { ok: true, messageId: message.id };
}

// ---------------------------------------------------------------- game night

/** Banada sends Game Night as plain sentences; this lays them out. */
function nightCard(words) {
  const colour = cards.COLOURS.amber;
  const called = /^Game night!\s*/.exec(words);
  if (called)
    return cards.card({ colour, picture: "night.jpg", parts: ["### Game night!", words.slice(called[0].length)] });

  if (/\b(wears|share) the Night Crown\b/.test(words)) {
    const at = words.lastIndexOf(" At the table:");
    const head = at < 0 ? words : words.slice(0, at);
    const table = at < 0 ? "" : words.slice(at + 1);
    return cards.card({
      colour,
      picture: "won.jpg",
      parts: [`${icons.text("crown")} **${head}**`, table && cards.SEPARATOR, table && `-# ${table}`],
    });
  }

  // Called off (or words this bot doesn't know yet).
  return cards.card({ colour, parts: [words] });
}

/**
 * Banada's Game Night: the announcement, or who won. `edit` is the id of an
 * earlier post to change (a moved or cancelled night); if that post is gone, a
 * new one is made. Pings nobody.
 */
async function night(client, body) {
  const content = text(body?.text, 1000);
  if (!content) throw new Error("text is missing.");
  const channel = await updatesChannel(client);
  const edit = text(body?.edit, 30);
  const post = cards.payload(nightCard(content));
  if (SNOWFLAKE.test(edit)) {
    const old = await channel.messages.fetch(edit).catch(() => null);
    if (old?.author?.id === client.user.id) {
      await old.edit(cards.asEdit(post));
      return { ok: true, messageId: old.id };
    }
  }
  const message = await channel.send(post);
  return { ok: true, messageId: message.id };
}

// ---------------------------------------------------------------- sign-in

// Discord's own "Unknown Member" and "Unknown User": a clear no.
const NOT_THERE = new Set([10007, 10013]);

/**
 * The owner's server: the one with the updates channel, else the only one
 * the owner owns. The bot may be in others, and being in one of those must
 * not let anybody into Banada.
 */
async function homeGuild(client, ownerId) {
  const { channelId } = settings();
  if (channelId) {
    const channel = await client.channels.fetch(channelId).catch(() => null);
    if (channel?.guild) return channel.guild;
  }
  const owned = [...client.guilds.cache.values()].filter((g) => ownerId && g.ownerId === String(ownerId));
  if (owned.length === 1) return owned[0];
  throw new Error("I don't know which server is yours. Run /banada-updates there first.");
}

/**
 * Is this Discord user in the owner's server, and with which roles (their ids,
 * without @everyone)? Throws when that can't be told.
 */
async function member(client, userId, ownerId) {
  if (!SNOWFLAKE.test(String(userId))) throw new Error("That isn't a Discord user id.");
  const guild = await homeGuild(client, ownerId);
  try {
    // `force`: someone who left a moment ago may still be in the cache.
    const found = await guild.members.fetch({ user: String(userId), force: true });
    return { member: true, roles: [...found.roles.cache.keys()].filter((id) => id !== guild.id) };
  } catch (err) {
    if (NOT_THERE.has(err?.code)) return { member: false };
    throw new Error("Discord didn't say whether they're in the server.");
  }
}

/**
 * The people in the owner's server, bots left out, for Banada Admin's list of
 * who is and isn't on Banada. `joined`: when they joined, in seconds.
 */
async function members(client, ownerId) {
  const guild = await homeGuild(client, ownerId);
  let all;
  try {
    all = await guild.members.fetch(); // needs the GuildMembers intent
  } catch {
    // Discord only hands out the whole list every so often: what the bot
    // already holds will do, if that is everyone.
    all = guild.members.cache;
    if (all.size < guild.memberCount) throw new Error("Discord didn't say who is in the server. Try again in a minute.");
  }
  return [...all.values()]
    .filter((m) => !m.user.bot)
    .map((m) => ({
      id: m.id,
      username: m.user.username,
      name: m.displayName,
      joined: m.joinedTimestamp ? Math.floor(m.joinedTimestamp / 1000) : 0,
    }));
}

// The packages that can give a member a role for something they do themselves.
const SELF_ASSIGN = ["autorole", "levels", "autoresponder", "voicemaster", "boosterrole"];

/** The ids of the roles members of a server can get by themselves through this bot. */
function selfAssignRoles(guildId) {
  return new Set(SELF_ASSIGN.flatMap((name) => features.api(name)?.selfAssignRoles?.(guildId) ?? []));
}

/**
 * The roles of the owner's server, highest first, without @everyone and the
 * managed ones (bots, boosts, links). `selfAssign`: members can get it by themselves.
 */
async function roles(client, ownerId) {
  const guild = await homeGuild(client, ownerId);
  let all;
  try {
    all = await guild.roles.fetch(); // from Discord, so a deleted role is gone
  } catch {
    throw new Error("Discord didn't say which roles the server has.");
  }
  const own = selfAssignRoles(guild.id);
  return [...all.values()]
    .filter((r) => r.id !== guild.id && !r.managed)
    .sort((a, b) => b.rawPosition - a.rawPosition || (BigInt(a.id) < BigInt(b.id) ? -1 : 1))
    .map((r) => ({ id: r.id, name: r.name, color: r.hexColor, selfAssign: own.has(r.id) }));
}

// ---------------------------------------------------------------- play in voice

/** A friend's "Play in voice": who, what, and how far into it they are (seconds). */
function parsePlay(body) {
  const discordId = text(body?.discordId, 30);
  if (!SNOWFLAKE.test(discordId)) throw new Error("That isn't a Discord user id.");
  // No colons, so this is always a search and never a link to open: "http:host"
  // and "https:/host" are addresses too.
  const words = (value) => text(value, 200).replace(/[:\\]/g, " ").replace(/\s+/g, " ").trim();
  const title = words(body?.title);
  if (!title) throw new Error("title is missing.");
  const position = Number(body?.position);
  return {
    discordId,
    query: `${words(body?.artist)} ${title}`.trim(),
    position: Number.isFinite(position) && position > 0 ? Math.min(Math.floor(position), 36000) : 0,
  };
}

// Too close to either end to be worth jumping to.
const SEEK_MARGIN = 5;
let plays = 0;

// guildId -> what is still being started there. DisTube has no queue until the
// bot has joined, so a second press in that moment must wait for the first.
const starting = new Map();

/** Search, join and play; then jump to where the friend was. */
async function startPlaying(client, channel, member, request, first) {
  const ticket = `banada-${++plays}`;
  try {
    await client.distube.play(channel, request.query, {
      member,
      textChannel: channel,
      metadata: { banada: ticket },
    });
    if (!first || request.position < SEEK_MARGIN) return;
    const queue = client.distube.getQueue(channel.guild.id);
    const song = queue?.songs?.[0];
    if (song?.metadata?.banada === ticket && request.position < song.duration - SEEK_MARGIN)
      await queue.seek(request.position);
  } catch (err) {
    console.error("[banada play]", err);
    await channel
      .send({ content: `❌ Couldn't play **${escapeMarkdown(request.query)}** from Banada.`, allowedMentions: { parse: [] } })
      .catch(() => {});
  }
}

/**
 * Plays a friend's song in the voice channel they are in. Answers at once
 * with `result`: "playing", "queued", "not_in_voice", "busy" (music is on in
 * another channel) or "no_access" (the bot can't join or speak there, or this
 * member may not use /play). Searching and joining go on afterwards.
 */
async function play(client, body, ownerId) {
  const request = parsePlay(body);
  const guild = await homeGuild(client, ownerId);
  const channel = guild.voiceStates.cache.get(request.discordId)?.channel;
  if (!channel) return { result: "not_in_voice" };
  const me = guild.members.me ?? (await guild.members.fetchMe());
  const member = await guild.members.fetch(request.discordId);
  // The same /ignore, /access and command levels as /play.
  const access = require("../../core/access");
  const guard = require("../../core/guard");
  if (access.commandBlock({ guildId: guild.id, member, channel }, "play", "play") || guard.authorizeClassic(member, "play"))
    return { result: "no_access" };
  // Nothing is awaited from here to `starting.set`, so two presses can't cross.
  const queue = client.distube.getQueue(guild.id);
  const pending = starting.get(guild.id);
  const playing = pending?.channelId ?? queue?.voiceChannel?.id;
  if (playing && playing !== channel.id) return { result: "busy" };
  const can = channel.permissionsFor(me);
  if (!can?.has([PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.Connect, PermissionsBitField.Flags.Speak]))
    return { result: "no_access" };
  // Full, or the bot is timed out.
  if (!playing && me.voice?.channelId !== channel.id && channel.joinable === false) return { result: "no_access" };
  const first = !pending && !queue?.songs?.length;
  const promise = Promise.resolve(pending?.promise).then(() => startPlaying(client, channel, member, request, first));
  const mine = { channelId: channel.id, promise };
  starting.set(guild.id, mine);
  void promise.finally(() => {
    if (starting.get(guild.id) === mine) starting.delete(guild.id);
  });
  return { result: first ? "playing" : "queued", channel: channel.name };
}

// ---------------------------------------------------------------- alerts

const sentAlerts = [];

function parseAlert(body) {
  const title = text(body?.title, 200);
  if (!title) throw new Error("title is missing.");
  return { title, text: text(body?.text, 3500), friend: text(body?.friend, 100) };
}

/** True when another alert may go out now (and counts it). */
function alertAllowed(now = Date.now()) {
  while (sentAlerts.length && now - sentAlerts[0] > 3600_000) sentAlerts.shift();
  if (sentAlerts.length >= ALERTS_PER_HOUR) return false;
  sentAlerts.push(now);
  return true;
}

async function alert(client, body, ownerId) {
  const a = parseAlert(body);
  if (!ownerId) throw new Error("OWNER_ID is not set in config.json.");
  if (!alertAllowed()) return { ok: false, skipped: "Too many alerts this hour." };
  const user = await client.users.fetch(ownerId);
  await user.send({
    embeds: [
      new EmbedBuilder()
        .setTitle(`🛟 ${a.title}`)
        .setDescription(a.text || "Open Banada Admin to see it.")
        .setColor(0xfb7185)
        .setFooter({ text: a.friend ? `Banada · ${a.friend}` : "Banada" })
        .setTimestamp(new Date()),
    ],
  });
  return { ok: true };
}

// ---------------------------------------------------------------- server status

/** Checks a status update from Banada Admin. */
function parseStatus(body) {
  const players = Array.isArray(body?.players)
    ? body.players.map((p) => text(p, 32)).filter(Boolean).slice(0, 100)
    : [];
  const max = Number(body?.max);
  return {
    online: body?.online === true,
    players,
    max: Number.isInteger(max) && max > 0 && max < 100000 ? max : null,
    name: text(body?.name, 100),
    address: text(body?.address, 200),
    version: text(body?.version, 60),
  };
}

let lastStatus = null; // { ...parseStatus(), at }

function setStatus(body, now = Date.now()) {
  lastStatus = { ...parseStatus(body), at: now };
  return { ok: true };
}

/** What /server says, as plain lines. `status` is lastStatus (or a test's). */
function describeStatus(status, now = Date.now()) {
  if (!status || now - status.at > STATUS_STALE_MS)
    return { state: "unknown", title: "🤷 Can't tell right now", lines: ["Banada Admin isn't running, so I can't see the server. Ask Thomas."] };
  const name = status.name || "The Minecraft server";
  if (!status.online) return { state: "offline", title: `🔴 ${name} is offline`, lines: [] };
  const count = status.players.length;
  const lines = [
    count === 0
      ? "Nobody is playing right now."
      : `${count}${status.max ? ` of ${status.max}` : ""} playing: ${status.players.join(", ")}`,
  ];
  if (status.version) lines.push(`Version: ${status.version}`);
  if (status.address) lines.push(`Address: \`${status.address}\``);
  return { state: "online", title: `🟢 ${name} is online`, lines };
}

const currentStatus = () => lastStatus;

const STATUS_LOOK = {
  online: { colour: cards.COLOURS.mint, dot: "dot_mint", picture: "server.jpg" },
  offline: { colour: cards.COLOURS.coral, dot: "dot_coral" },
  unknown: { colour: cards.COLOURS.amber, dot: "dot_amber" },
};

/** What /server shows, from describeStatus(). */
function serverCard({ state, title, lines }) {
  const look = STATUS_LOOK[state];
  // The dot takes the place of the title's emoji.
  const heading = `### ${icons.text(look.dot)} ${title.replace(/^\S+\s+/, "")}`;
  const [first, ...rest] = lines;
  return cards.card({
    colour: look.colour,
    picture: look.picture,
    parts: [
      heading,
      first,
      rest.length > 0 && cards.SEPARATOR,
      rest.length > 0 && rest.map((l) => `-# ${l}`).join("\n"),
    ],
  });
}

module.exports = {
  picture,
  linkToken,
  settings,
  updateSettings,
  setChannel,
  parseAnnouncement,
  announcementCard,
  announcementMessage,
  announce,
  parseHatch,
  hatchCard,
  hatch,
  parseBuddyNews,
  buddyNewsCard,
  buddyNews,
  night,
  nightCard,
  homeGuild,
  member,
  members,
  roles,
  selfAssignRoles,
  parsePlay,
  play,
  parseAlert,
  alertAllowed,
  alert,
  parseStatus,
  setStatus,
  describeStatus,
  currentStatus,
  serverCard,
  STATUS_STALE_MS,
};
