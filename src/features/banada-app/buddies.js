/**
 * Banada Bot answers a friend as their buddy: mention the bot (or reply to it,
 * or to the buddy) and the answer wears the buddy's name and picture.
 *
 * The site server says whose buddy is whose (PUT /api/banada/faces). Off until
 * the owner turns it on with /banada-buddy-replies: "me" (the owner only, any
 * buddy) or "friends" (those whose buddy is one of the friends' series). Only
 * in the server of the updates channel, one answer per mention, never a ping.
 *
 * Saved in data/banada-buddies.json: the mode and the faces.
 */
const store = require("../../utils/store");
const service = require("./service");
// Each species' own lines, in its story voice (safe anywhere: no chapter is spoiled).
const VOICES = require("./voices.json");

const FILE = "banada-buddies";
const MODES = ["off", "me", "friends"];
const COOLDOWN_MS = 30 * 1000;
const WEBHOOK_NAME = "Banada buddies";
const MAX_FACES = 200;
const SNOWFLAKE = /^\d{5,25}$/;

// What it says, by temper, for a species with no voice here.
const LINES = {
  sleepy: ["Mm? I'm up. I'm mostly up.", "You woke me. Worth it.", "Five more minutes, then I'm all yours.", "I was dreaming about fish. Hi."],
  nosy: ["Ooh, who were you talking to before me?", "Yes? Tell me everything.", "I heard my name. Well, nearly my name.", "What's that you're playing? Can I see?"],
  brave: ["Right here. Who needs fighting?", "You called, I came. Through a blizzard, probably.", "Stand behind me. Just in case.", "Ready. For what? Doesn't matter."],
  chatty: ["Hi! Hi. I've got so much to tell you.", "You said something! I was waiting!", "Oh good, company. So, the snow today.", "I practised saying hello. Hello!"],
  gremlin: ["I didn't touch anything. Why, what's missing?", "You rang? I was busy being a problem.", "Hello. Ignore the smoke.", "I can help. I probably shouldn't."],
};

const answered = new Map(); // discord id -> when
const sent = new Map(); // message id -> discord id whose buddy wrote it

function load() {
  const s = store.read(FILE, {});
  return {
    mode: MODES.includes(s?.mode) ? s.mode : "off",
    faces: s?.faces && typeof s.faces === "object" ? s.faces : {},
  };
}

function setMode(mode) {
  if (!MODES.includes(mode)) throw new Error("mode must be off, me or friends.");
  store.write(FILE, { ...load(), mode });
}

const clean = (value, max) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** The whole list from the site server; it replaces the one before. */
function setFaces(body) {
  if (!Array.isArray(body?.faces)) throw new Error("faces is missing.");
  const faces = {};
  for (const f of body.faces.slice(0, MAX_FACES)) {
    const id = clean(f?.discordId, 30);
    const name = clean(f?.name, 40);
    if (!SNOWFLAKE.test(id) || !name) continue;
    faces[id] = {
      name,
      temper: Object.hasOwn(LINES, f.temper) ? f.temper : "chatty",
      picture: service.picture(f),
      legend: f.legend === true,
      species: Object.hasOwn(VOICES, f.species) ? f.species : "",
    };
  }
  store.write(FILE, { ...load(), faces });
  return { ok: true, count: Object.keys(faces).length };
}

/** The buddy that answers this user, or null for the plain bot. */
function faceFor(userId, ownerId) {
  const { mode, faces } = load();
  const face = faces[userId];
  if (!face || mode === "off") return null;
  if (mode === "me") return userId === String(ownerId) ? face : null;
  return face.legend ? face : null;
}

/** Is this message for the bot: a mention, a reply to it, or a reply to a buddy? */
function addressed(message, botId) {
  return Boolean(
    message.mentions?.users?.has(botId) ||
      message.mentions?.repliedUser?.id === botId ||
      sent.has(message.reference?.messageId)
  );
}

function line(face, random = Math.random) {
  const lines = VOICES[face.species] ?? LINES[face.temper];
  return lines[Math.floor(random() * lines.length)];
}

/** The bot's own webhook in the channel (or the thread's parent). */
async function webhookFor(client, channel) {
  const home = channel.isThread?.() ? channel.parent : channel;
  if (!home?.fetchWebhooks) return null;
  const hooks = await home.fetchWebhooks();
  return (
    hooks.find((h) => h.owner?.id === client.user.id && h.name === WEBHOOK_NAME && h.token) ??
    home.createWebhook({ name: WEBHOOK_NAME })
  );
}

async function say(client, message, face) {
  const content = line(face);
  const allowedMentions = { parse: [] };
  try {
    const hook = await webhookFor(client, message.channel);
    if (hook) {
      const threadId = message.channel.isThread?.() ? message.channel.id : undefined;
      return await hook.send({ content, username: face.name, avatarURL: face.picture ?? undefined, allowedMentions, threadId });
    }
  } catch {
    // No Manage Webhooks here, or a name Discord refuses: answer as the bot, wearing the buddy inside.
  }
  const author = { name: face.name, iconURL: face.picture ?? undefined };
  return message.reply({
    embeds: [{ author: { name: author.name, icon_url: author.iconURL }, description: content }],
    allowedMentions: { parse: [], repliedUser: false },
    failIfNotExists: false,
  });
}

async function onMessage(client, message, now = Date.now()) {
  if (!message.inGuild() || message.author.bot || message.system || message.webhookId) return false;
  if (!addressed(message, client.user.id)) return false;
  const face = faceFor(message.author.id, client.owner);
  if (!face) return false;
  // Only in the server Banada posts in.
  const { channelId } = service.settings();
  const home = channelId ? await client.channels.fetch(channelId).catch(() => null) : null;
  if (!home || home.guildId !== message.guildId) return false;
  if (now - (answered.get(message.author.id) ?? 0) < COOLDOWN_MS) return false;
  answered.set(message.author.id, now);
  const reply = await say(client, message, face).catch(() => null);
  if (reply?.id) {
    sent.set(reply.id, message.author.id);
    if (sent.size > 500) sent.delete(sent.keys().next().value);
  }
  return Boolean(reply);
}

module.exports = { line, setMode, setFaces, faceFor, addressed, onMessage, load, MODES, LINES, COOLDOWN_MS };
