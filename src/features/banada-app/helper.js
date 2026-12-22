/**
 * The helper: one trusted friend, named by the bot owner with /banada-helper,
 * who can let a waiting person in and ask for a Minecraft server restart.
 *
 * Banada's site server sends who is waiting (PUT /api/banada/waiting), asks
 * what to do (GET /api/banada/asks) and reports how a restart went
 * (PUT /api/banada/asks/<id>).
 *
 * Saved in data/banada-helper.json: the helper, who was announced, the limit
 * counters, the pending restart and a record of what was done. The waiting
 * list itself is only kept in memory.
 */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, PermissionFlagsBits, escapeMarkdown } = require("discord.js");
const { randomBytes } = require("crypto");
const store = require("../../utils/store");
const { DANGEROUS } = require("../../core/guard");
const service = require("./service");

const FILE = "banada-helper";
const PREFIX = "bhost";

const DAY = 24 * 3600_000;
const LIST_FRESH_MS = 15 * 60_000;
const ASK_MS = 120_000;
const LET_INS_PER_DAY = 3; // the helper only
const RESTART_GAP_MS = 15 * 60_000; // everybody
const RESTARTS_PER_DAY = 4; // everybody
const TRIES_PER_HOUR = 12; // the helper's presses, whatever came of them
const NEWS_PER_HOUR = 10; // messages about people waiting
const HOUR = 3600_000;
const RECORD_MAX = 1000;
const SNOWFLAKE = /^\d{5,25}$/;
const NOT_THERE = new Set([10007, 10013]); // Unknown Member, Unknown User

// Tests swap these for a fake clock.
const clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms).unref(),
};

function load() {
  const saved = store.read(FILE, {});
  const s = saved && typeof saved === "object" ? saved : {};
  const list = (v) => (Array.isArray(v) ? v : []);
  return {
    helper: SNOWFLAKE.test(String(s.helper ?? "")) ? String(s.helper) : null,
    announced: list(s.announced),
    letIns: list(s.letIns),
    restarts: list(s.restarts),
    tries: list(s.tries),
    news: list(s.news),
    ask: s.ask && typeof s.ask === "object" ? s.ask : null,
    record: list(s.record),
  };
}

/** Reads, changes and writes in one go (nothing is awaited in between). */
function update(change) {
  const state = load();
  const result = change(state);
  store.write(FILE, state);
  return result;
}

// ---------------------------------------------------------------- who

const isOwner = (client, userId) => Boolean(client.owner) && String(userId) === String(client.owner);
const isHelper = (userId) => load().helper === String(userId);
const allowed = (client, userId) => isOwner(client, userId) || isHelper(userId);

/** A name from outside, safe to put in a message: one line, no formatting or links. */
function safe(value) {
  const line = String(value ?? "").replace(/\s+/g, " ").trim() || "someone";
  return escapeMarkdown(line, { maskedLink: true, heading: true, bulletedList: true, numberedList: true }).replace(/[<>]/g, "\\$&");
}

const userName = (user) => user.globalName || user.username || String(user.id);

/** The member, or null when they clearly aren't there. Throws when Discord can't say. */
async function fetchMember(guild, userId) {
  try {
    return await guild.members.fetch({ user: String(userId), force: true });
  } catch (err) {
    if (NOT_THERE.has(err?.code)) return null;
    throw err;
  }
}

/** True when the owner, or a helper who is still in the server. */
async function stillHere(client, userId) {
  if (isOwner(client, userId)) return true;
  const guild = await service.homeGuild(client, client.owner);
  return Boolean(await fetchMember(guild, userId));
}

// ---------------------------------------------------------------- record and DMs

function record(who, what, target, result) {
  update((s) => {
    s.record.push({ at: clock.now(), who: String(who), what, target, result });
    s.record = s.record.slice(-RECORD_MAX);
  });
}

/** True when the DM got there. DMs can be closed; that is never an error. */
async function dm(client, userId, payload) {
  if (!userId) return false;
  try {
    const user = await client.users.fetch(String(userId));
    await user.send({ ...payload, allowedMentions: { parse: [] } });
    return true;
  } catch (err) {
    console.warn(`[banada helper] couldn't DM ${userId}: ${err.message}`);
    return false;
  }
}

const tellOwner = (client, content) => dm(client, client.owner, { content });

/** Counts one more of `kind` this hour. Returns how many that makes, or null at the limit. */
function count(kind, limit) {
  return update((s) => {
    const now = clock.now();
    s[kind] = s[kind].filter((at) => now - at < HOUR);
    if (s[kind].length >= limit) return null;
    s[kind].push(now);
    return s[kind].length;
  });
}

const TOO_MANY = "That's a lot of tries. Wait an hour and try again.";

/** False when the helper has pressed too often this hour. The owner hears of it once. */
async function mayTry(client, presser) {
  if (isOwner(client, presser.id)) return true;
  const tries = count("tries", TRIES_PER_HOUR);
  if (tries === TRIES_PER_HOUR) await tellOwner(client, `Helper ${safe(userName(presser))} has tried ${TRIES_PER_HOUR} things in the last hour. More are refused for now.`);
  return tries !== null;
}

// ---------------------------------------------------------------- naming the helper

async function setHelper(client, user) {
  if (user.bot || user.system) return "A bot can't be the helper.";
  if (isOwner(client, user.id)) return "You're the owner, so you can already do all of it.";
  let member;
  try {
    member = await fetchMember(await service.homeGuild(client, client.owner), user.id);
  } catch (err) {
    console.warn("[banada helper]", err.message);
    return "I couldn't check that they're in your server. Try again in a moment.";
  }
  if (!member) return "They aren't in your server, so they can't be the helper.";
  const dropped = update((s) => {
    const changed = s.helper !== String(user.id);
    s.helper = String(user.id);
    return changed ? dropAsk(s) : null;
  });
  if (dropped?.ready) await ended(client, dropped, "cancelled", "The restart was cancelled.");
  return `${safe(userName(user))} is your helper now. They can use \`/banada-host\`.`;
}

async function removeHelper(client) {
  const { helper, dropped } = update((s) => {
    const was = s.helper;
    s.helper = null;
    return { helper: was, dropped: dropAsk(s) };
  });
  if (dropped?.ready) await ended(client, dropped, "cancelled", "The restart was cancelled.");
  const note = dropped ? " The waiting restart was cancelled." : "";
  return (helper ? "The helper is removed." : "There was no helper.") + note;
}

/** What /banada-helper show says. */
function describe(count = 20) {
  const s = load();
  const lines = [s.helper ? `Helper: <@${s.helper}>` : "There's no helper."];
  const recent = s.record.slice(-count).reverse();
  if (!recent.length) lines.push("Nothing has been done yet.");
  else
    lines.push("", ...recent.map((r) =>
      `<t:${Math.floor(r.at / 1000)}:f> <@${r.who}> · ${r.what}${r.target ? ` ${safe(r.target).slice(0, 60)}` : ""} · ${r.result}`));
  return lines.join("\n").slice(0, 4096);
}

// ---------------------------------------------------------------- who is waiting

let waiting = null; // { role, people, at }
let announcing = Promise.resolve();

function parseWaiting(body) {
  if (!Array.isArray(body?.people)) throw new Error("people is missing.");
  const line = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
  const role = SNOWFLAKE.test(String(body.role?.id ?? "")) ? { id: String(body.role.id), name: line(body.role.name, 100) } : null;
  const seen = new Set();
  const people = [];
  for (const p of body.people.slice(0, 50)) {
    const discordId = String(p?.discordId ?? "");
    if (!SNOWFLAKE.test(discordId) || seen.has(discordId)) continue;
    seen.add(discordId);
    const username = line(p.username, 40);
    people.push({ discordId, username, name: line(p.name, 80) || username || discordId });
  }
  return { role, people };
}

/** PUT /api/banada/waiting. The DMs go out afterwards, one list at a time. */
function putWaiting(client, body) {
  waiting = { ...parseWaiting(body), at: clock.now() };
  const ids = new Set(waiting.people.map((p) => p.discordId));
  update((s) => void (s.announced = s.announced.filter((id) => ids.has(id))));
  announcing = announcing.then(() => announceNew(client)).catch((err) => console.error("[banada helper]", err));
  return { ok: true };
}

const idle = () => announcing;

const letInButton = (person, label = "Let in") =>
  new ButtonBuilder().setCustomId(`${PREFIX}:ask:${person.discordId}`).setLabel(label.slice(0, 80)).setStyle(ButtonStyle.Success);

const nameLine = (p) => `**${safe(p.name)}**${p.username ? ` (@${safe(p.username)})` : ""}`;

async function announceNew(client) {
  const list = waiting;
  const done = new Set(load().announced);
  const fresh = list.people.filter((p) => !done.has(p.discordId));
  if (!fresh.length) return;

  const guild = await service.homeGuild(client, client.owner);
  const known = [];
  for (const person of fresh) {
    try {
      known.push({ person, inServer: Boolean(await fetchMember(guild, person.discordId)) });
    } catch {
      // Discord couldn't say: leave them for the next list.
    }
  }
  if (!known.length) return;

  // The helper hears only about people they could let in.
  let helper = load().helper;
  if (helper && !(await stillHere(client, helper).catch(() => false))) helper = null;

  const told = [];
  const left = NEWS_PER_HOUR - load().news.filter((at) => clock.now() - at < HOUR).length;
  if (left <= 0) return; // told later, with a later list
  if (known.length > Math.min(3, left)) {
    count("news", NEWS_PER_HOUR);
    const summary = (n) => ({ content: `${n} ${n === 1 ? "person is" : "people are"} waiting to get into Banada. Use \`/banada-host waiting\` to see them.` });
    let sent = await dm(client, client.owner, summary(known.length));
    const inServer = known.filter((k) => k.inServer).length;
    if (helper && helper === load().helper && inServer) sent = (await dm(client, helper, summary(inServer))) || sent;
    if (sent) told.push(...known.map((k) => k.person.discordId));
  } else {
    for (const { person, inServer } of known) {
      count("news", NEWS_PER_HOUR);
      const picture = await client.users.fetch(person.discordId).then((u) => u.displayAvatarURL({ size: 128 })).catch(() => null);
      const note = !inServer
        ? "They aren't in your server yet, so there's no button."
        : !list.role
          ? "No waiting role is picked in Banada Admin, so there's no button."
          : "";
      const embed = new EmbedBuilder()
        .setTitle("Someone is waiting to get in")
        .setDescription(note ? `${nameLine(person)}\n${note}` : nameLine(person))
        .setThumbnail(picture)
        .setColor(0x22d3ee)
        .setFooter({ text: "Banada" });
      const payload = { embeds: [embed], components: note ? [] : [new ActionRowBuilder().addComponents(letInButton(person))] };
      let sent = await dm(client, client.owner, payload);
      // Asked again here: the helper may have been removed while this was going.
      if (!note && helper && helper === load().helper) sent = (await dm(client, helper, payload)) || sent;
      if (sent) told.push(person.discordId);
    }
  }
  // Anyone no message reached is tried again with the next list.
  const still = new Set(waiting.people.map((p) => p.discordId));
  update((s) => void (s.announced = [...new Set([...s.announced, ...told.filter((id) => still.has(id))])]));
}

const listIsFresh = () => Boolean(waiting) && clock.now() - waiting.at <= LIST_FRESH_MS;
const findWaiting = (discordId) => (listIsFresh() ? waiting.people.find((p) => p.discordId === String(discordId)) : null);

/** /banada-host waiting: up to 5 people with a Let in button each. */
async function waitingMessage(client, userId) {
  const plain = (content) => ({ content, components: [], allowedMentions: { parse: [] } });
  if (!allowed(client, userId)) return plain("Only the helper and the bot's owner can use this.");
  if (!listIsFresh()) return plain("I haven't heard from Banada lately, so I can't tell who's waiting.");
  const { role, people } = waiting;
  if (!people.length) return plain("Nobody is waiting.");
  if (!role) return plain("No waiting role is picked in Banada Admin, so nobody can be let in from here.");
  const guild = await service.homeGuild(client, client.owner);
  if (!isOwner(client, userId) && !(await fetchMember(guild, userId))) return plain("You're not in the server any more.");
  const shown = [];
  let outside = 0;
  let more = false;
  for (const person of people) {
    const member = await fetchMember(guild, person.discordId);
    if (!member) outside++;
    else if (!member.roles.cache.has(role.id)) {
      if (shown.length === 5) {
        more = true;
        break;
      }
      shown.push(person);
    }
  }
  const lines = shown.map(nameLine);
  if (!shown.length) lines.push("Nobody can be let in right now.");
  if (more) lines.push("There are more. Run this again after these.");
  // Only the owner hears about people outside the server.
  if (outside && isOwner(client, userId)) lines.push(`${outside} waiting ${outside === 1 ? "isn't" : "aren't"} in your server.`);
  return {
    ...plain(lines.join("\n")),
    components: shown.length
      ? [new ActionRowBuilder().addComponents(shown.map((p) => letInButton(p, `Let in ${p.name}`)))]
      : [],
  };
}

// ---------------------------------------------------------------- letting in

const lettingIn = new Set(); // target ids being let in right now

/** Why the role can't be handed out, or null. */
function roleProblem(guild, me, role) {
  if (!role) return "That role doesn't exist any more.";
  if (role.id === guild.id || role.managed) return "That role can't be given out.";
  if (DANGEROUS.some((p) => role.permissions.has(p))) return "That role has moderator permissions, so I won't give it out.";
  if (!me.permissions.has(PermissionFlagsBits.ManageRoles)) return "I need the Manage Roles permission.";
  if (me.roles.highest.comparePositionTo(role) <= 0) return "That role is above mine, so I can't give it out.";
  return null;
}

/**
 * The final "yes" press. Everything is checked again here, from fresh data.
 * Resolves to the words for whoever pressed; never rejects. The helper's slot
 * is taken before anything is awaited.
 */
async function letIn(client, presser, targetId) {
  const id = String(targetId);
  if (!allowed(client, presser.id)) return "Only the helper and the bot's owner can use this.";
  if (lettingIn.has(id)) return "Already on it.";
  const helper = !isOwner(client, presser.id);
  const person = findWaiting(id);
  const label = person?.username || person?.name || id;
  const who = safe(userName(presser));
  const note = async (result, words) => {
    record(presser.id, "let in", label, result);
    if (helper) await tellOwner(client, `Helper ${who} · let in ${safe(label)}: ${words}`);
  };

  let slot = null;
  if (helper) {
    slot = update((s) => {
      const now = clock.now();
      s.letIns = s.letIns.filter((l) => now - l.at < DAY);
      if (s.letIns.length >= LET_INS_PER_DAY) return null;
      const taken = { at: now, key: randomBytes(8).toString("hex") };
      s.letIns.push(taken);
      return taken;
    });
    if (!slot) {
      const words = `You've let in ${LET_INS_PER_DAY} people in the last 24 hours. Try again later.`;
      await note("refused: limit", `refused, ${LET_INS_PER_DAY} in 24 hours already.`);
      return words;
    }
  }

  lettingIn.add(id);
  let worked = false;
  try {
    const stop = async (words, result = "refused") => {
      await note(result, words);
      return words;
    };
    if (!person) return await stop("They're not on the waiting list any more (or I haven't heard from Banada lately).");
    if (!waiting.role) return await stop("No waiting role is picked in Banada Admin.");
    const roleId = waiting.role.id;

    const guild = await service.homeGuild(client, client.owner);
    if (helper && !(await fetchMember(guild, presser.id))) return await stop("You're not in the server any more.");
    const roles = await guild.roles.fetch();
    const me = await guild.members.fetchMe({ force: true });
    const target = await fetchMember(guild, id);
    if (!target) return await stop("They aren't in the server.");
    const role = roles.get(roleId);
    const problem = roleProblem(guild, me, role);
    if (problem) return await stop(problem);
    if (target.roles.cache.has(roleId)) return await stop("They're already in.", "already in");

    // Things may have changed while Discord was answering. No await from here to the add.
    if (!allowed(client, presser.id)) return await stop("Only the helper and the bot's owner can use this.");
    if (!findWaiting(id) || waiting.role?.id !== roleId) return await stop("The waiting list just changed. Please try again.");
    await target.roles.add(role, `Banada: let in by ${userName(presser)} (${presser.id})`);
    worked = true;
    await note("done", "done.");
    return `Done. ${safe(label)} is in.`;
  } catch (err) {
    console.error("[banada helper] let in:", err);
    await note("failed", "it didn't work.");
    return "That didn't work. Please try again.";
  } finally {
    lettingIn.delete(id);
    if (slot && !worked) update((s) => void (s.letIns = s.letIns.filter((l) => l.key !== slot.key)));
  }
}

// ---------------------------------------------------------------- restarts

const WHY = {
  off: "Restarting from Discord is switched off in Banada Panel.",
  stopped: "The server is stopped, so it wasn't restarted.",
  busy: "The server is busy right now, so it wasn't restarted. Try again in a bit.",
  too_often: "It was restarted too recently. Try again later.",
  no_server: "There's no server set up to restart.",
};
const NO_ANSWER = "Banada Panel isn't open, so nothing happened.";

const replies = new Map(); // ask id -> the interaction to edit

const isOpen = (ask) => Boolean(ask) && !ask.state;
const giveBack = (s, id) => void (s.restarts = s.restarts.filter((r) => r.id !== id));

/** Drops a restart nobody has answered yet and gives its slot back. */
function dropAsk(s) {
  const ask = s.ask;
  if (!isOpen(ask)) return null;
  s.ask = null;
  giveBack(s, ask.id);
  return ask;
}

async function tellPresser(client, ask, content) {
  const interaction = replies.get(ask.id);
  if (interaction) {
    try {
      await interaction.editReply({ content, embeds: [], components: [], allowedMentions: { parse: [] } });
      return;
    } catch {
      /* too old to edit: DM instead */
    }
  }
  await dm(client, ask.by, { content });
}

/** A restart is over: record it, tell the presser and the owner. */
async function ended(client, ask, result, words) {
  record(ask.by, "restart", "", result);
  await tellPresser(client, ask, words);
  replies.delete(ask.id);
  await tellOwner(client, `Restart asked by ${safe(ask.name)}: ${words}`);
}

/** No answer in time. Called by the timer and before every look at the ask. */
async function expire(client) {
  const ask = update((s) => {
    if (!isOpen(s.ask) || clock.now() - s.ask.at < ASK_MS) return null;
    s.ask.state = "expired";
    giveBack(s, s.ask.id);
    return s.ask;
  });
  if (!ask) return;
  // Never published, so the presser was never told it was on its way.
  if (ask.ready) await ended(client, ask, "no answer", NO_ANSWER);
}

function armTimer(client, ask) {
  clock.setTimeout(() => void expire(client).catch((err) => console.error("[banada helper]", err)), Math.max(0, ask.at + ASK_MS - clock.now()));
}

/** After a bot restart, a pending ask still times out. */
function resume(client) {
  const { ask } = load();
  if (isOpen(ask)) armTimer(client, ask);
}

/**
 * The confirmed restart press. Resolves to the words for whoever pressed; never
 * rejects. The slot is taken before anything is awaited.
 */
async function askRestart(client, presser, interaction) {
  if (!allowed(client, presser.id)) return "Only the helper and the bot's owner can use this.";
  const name = userName(presser);
  const id = randomBytes(16).toString("hex");
  const taken = update((s) => {
    const now = clock.now();
    if (isOpen(s.ask) && now - s.ask.at < ASK_MS) return "pending";
    s.restarts = s.restarts.filter((r) => now - r.at < DAY);
    // An ask that timed out unseen still has its slot: give it back.
    if (isOpen(s.ask)) giveBack(s, s.ask.id);
    if (s.restarts.length >= RESTARTS_PER_DAY) return "day";
    if (s.restarts.some((r) => now - r.at < RESTART_GAP_MS)) return "gap";
    s.restarts.push({ at: now, id });
    s.ask = { id, at: now, by: String(presser.id), name, ready: false, state: null };
    return null;
  });
  if (taken === "pending") return "A restart is already on its way.";
  if (taken) {
    const words = taken === "gap"
      ? "The server was restarted less than 15 minutes ago. Try again later."
      : `That's ${RESTARTS_PER_DAY} restarts in 24 hours already. Try again later.`;
    record(presser.id, "restart", "", "refused: limit");
    await tellOwner(client, `${safe(name)} asked for a restart and was refused: ${words}`);
    return words;
  }

  let here = false;
  try {
    here = await stillHere(client, presser.id);
  } catch (err) {
    console.warn("[banada helper]", err.message);
  }
  // Removed as helper, or dropped, while Discord was answering?
  const ask = update((s) => {
    if (s.ask?.id !== id) return null;
    if (!here || !(isOwner(client, presser.id) || s.helper === String(presser.id))) {
      dropAsk(s);
      return null;
    }
    s.ask.ready = true;
    s.ask.at = clock.now();
    return s.ask;
  });
  if (!ask) {
    record(presser.id, "restart", "", "refused");
    await tellOwner(client, `${safe(name)} asked for a restart, but it didn't go through.`);
    return "I couldn't ask for that. Nothing happened.";
  }
  if (interaction) replies.set(id, interaction);
  armTimer(client, ask);
  record(presser.id, "restart", "", "asked");
  void tellOwner(client, `${safe(name)} asked for a server restart.`);
  return "Asked for a restart. Waiting for Banada Panel…";
}

/** GET /api/banada/asks */
async function getAsk(client) {
  await expire(client);
  const { ask } = load();
  return { restart: isOpen(ask) && ask.ready ? { id: ask.id, at: Math.floor(ask.at / 1000) } : null };
}

/** PUT /api/banada/asks/<id> */
async function answerAsk(client, id, body) {
  const state = body?.state;
  if (!["restarting", "up", "refused"].includes(state)) throw new Error("That isn't a state I know.");
  const why = body.why ?? null;
  if (why !== null && !Object.hasOwn(WHY, why)) throw new Error("That isn't a reason I know.");
  await expire(client);
  const outcome = update((s) => {
    const ask = s.ask;
    if (!ask || ask.id !== id || !ask.ready) return null;
    // Already over, or a repeat: nothing more to say.
    if (ask.state === "up" || ask.state === "refused" || ask.state === state) return { ask, quiet: true };
    const late = ask.state === "expired";
    ask.state = state;
    if (state === "refused") giveBack(s, id);
    // A late yes: it is happening after all, so it counts.
    else if (late) s.restarts.push({ at: ask.at, id });
    return { ask, quiet: late && state === "refused" };
  });
  if (!outcome) throw new Error("I don't know that request.");
  const { ask, quiet } = outcome;
  if (quiet) return { ok: true };
  if (state === "restarting") await tellPresser(client, ask, "The server is restarting. I'll say when it's back.");
  else if (state === "up") await ended(client, ask, "up", "The server is back up.");
  else await ended(client, ask, why ? `refused (${why})` : "refused", WHY[why] ?? "The restart was refused, so nothing happened.");
  return { ok: true };
}

// ---------------------------------------------------------------- buttons

/** "Let in" (from a DM or /banada-host waiting), then "Are you sure?". */
async function onButton(interaction, client, [action, targetId]) {
  const ephemeral = { flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } };
  if (!allowed(client, interaction.user.id))
    return interaction.reply({ content: "Only the helper and the bot's owner can use this.", ...ephemeral });
  if (action === "no") return interaction.update({ content: "Cancelled.", components: [] });
  if (action === "ask") {
    const person = findWaiting(targetId);
    if (!person) return interaction.reply({ content: "They're not on the waiting list any more (or I haven't heard from Banada lately).", ...ephemeral });
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${PREFIX}:yes:${person.discordId}`).setLabel("Yes, let them in").setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`${PREFIX}:no`).setLabel("Cancel").setStyle(ButtonStyle.Secondary)
    );
    return interaction.reply({ content: `Are you sure? Let in ${nameLine(person)}?`, components: [row], ...ephemeral });
  }
  if (action === "yes") {
    if (!(await mayTry(client, interaction.user))) return interaction.update({ content: TOO_MANY, components: [] });
    const job = letIn(client, interaction.user, targetId); // takes the slot now
    await interaction.update({ content: "Working on it…", components: [] });
    await interaction.editReply({ content: await job, components: [], allowedMentions: { parse: [] } });
  }
}

module.exports = {
  PREFIX,
  NO_ANSWER,
  clock,
  safe,
  allowed,
  isOwner,
  setHelper,
  removeHelper,
  describe,
  parseWaiting,
  putWaiting,
  idle,
  waitingMessage,
  letIn,
  askRestart,
  getAsk,
  answerAsk,
  resume,
  onButton,
  mayTry,
  TOO_MANY,
  load,
};
