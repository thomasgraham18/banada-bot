/**
 * The bot's cards (Components V2), built offline.
 *   npm test
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "banada-cards-test-"));
const { Collection, MessageFlags } = require("discord.js");
const cards = require("../core/cards");
const icons = require("../utils/icons");
const player = require("../utils/player");
const announce = require("../utils/announce");
const service = require("../features/banada-app/service");
const stages = require("../features/banada-app/stages.json");
const help = require("../features/general/helpCard");
const music = require("../features/music/reply");
const levels = require("../features/levels/commands/levels");
const formula = require("../features/levels/formula");
const leaderboards = require("../features/automation/leaderboards");
const boards = require("../features/automation/db");
const fmt = require("../features/automation/format");

const realHas = cards.has;
cards.has = () => true; // as if every picture were there

const COLOUR = cards.COLOURS;
const V2 = MessageFlags.IsComponentsV2;

const flatten = (components) =>
  components.flatMap((c) => [c, ...flatten([...(c.components ?? []), ...(c.accessory ? [c.accessory] : [])])]);
const json = (message) => message.components.map((c) => c.toJSON());
const texts = (message) => flatten(json(message)).map((c) => c.content).filter((t) => t !== undefined);
const pictures = (message) => flatten(json(message)).flatMap((c) => c.items ?? []).map((i) => i.media.url);

/** Everything a card must be: serialisable, within limits, no legacy fields, no pings. */
function check(message, { flags = true } = {}) {
  const all = flatten(json(message));
  assert.ok(all.length <= 40, `${all.length} components`);
  assert.ok(texts(message).join("").length <= 4000, "too much text");
  assert.ok(texts(message).every((t) => t.length > 0), "empty text block");
  assert.ok(!message.content && !message.embeds?.length, "content or embeds beside components");
  assert.deepEqual(message.allowedMentions.parse, []);
  if (flags) assert.ok(message.flags & V2);
  return message;
}

const song = (n, extra = {}) => ({
  name: `Song ${n}`,
  url: `https://youtu.be/${n}`,
  duration: 228,
  formattedDuration: "03:48",
  thumbnail: "https://i.ytimg.com/vi/x/hqdefault.jpg",
  uploader: { name: "Uploader" },
  user: "<@5>",
  ...extra,
});
const queue = (extra = {}) => ({
  songs: [1, 2, 3, 4, 5].map((n) => song(n)),
  previousSongs: [],
  paused: false,
  autoplay: true,
  repeatMode: 0,
  volume: 100,
  currentTime: 84,
  formattedDuration: "19:00",
  ...extra,
});

/** Pretends every emoji in the lead's list was uploaded. */
async function uploadEmojis(fail = () => false) {
  const names = ["playing", "crown", "dot_mint", "medal_1", "pause_amber", "skip_cyan", "bar_empty", "bar_empty_end"];
  for (const c of ["cyan", "amber", "violet"])
    for (const p of ["start", "fill", "knob_start", "knob", "knob_end"]) names.push(`bar_${c}_${p}`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "banada-emoji-"));
  for (const n of names) fs.writeFileSync(path.join(dir, `${n}.${n === "playing" ? "gif" : "png"}`), "");
  let id = 100000000000000000n;
  const have = new Collection();
  for (const [prefix, list] of [["np_", Object.keys(icons.FALLBACKS)], ["bb_", names]])
    for (const n of list) {
      if (fail(prefix + n)) continue;
      have.set(String(id), { id: String(id++), name: prefix + n, animated: n === "playing" });
    }
  await icons.sync({ application: { emojis: { fetch: async () => have, create: async () => Promise.reject(new Error("no")) } } }, dir);
}

// Runs first: the emoji map only ever grows.
test("without the emojis, text falls back to Unicode and there is no emoji bar", () => {
  assert.equal(icons.bar(0.5, "cyan"), null);
  assert.equal(icons.text("playing"), "▶️");
  assert.equal(icons.get("skip_cyan"), "⏭️");
  const message = check(player.buildPlayer({}, queue()), { flags: false });
  assert.match(texts(message).join("\n"), /`01:24` ━+●─+ `03:48`\n-# Volume 100%/);
});

test("player, ended and queue list cards", () => {
  const playing = check(player.buildPlayer({}, queue()), { flags: false });
  assert.deepEqual(pictures(playing), [`${cards.CARDS_URL}playing.jpg`]);
  assert.equal(json(playing)[0].accent_color, COLOUR.cyan);
  const paused = player.buildPlayer({}, queue({ paused: true }));
  assert.equal(json(paused)[0].accent_color, COLOUR.amber);
  assert.match(texts(paused)[0], /PAUSED/);
  const live = player.buildPlayer({}, queue({ songs: [song(1, { isLive: true, thumbnail: null })] }));
  assert.match(texts(live).join("\n"), /\*\*LIVE\*\*/);

  const ended = check(player.buildEnded({}, song(1)), { flags: false });
  assert.deepEqual(pictures(ended), []);
  assert.equal(json(ended)[0].accent_color, COLOUR.violet);
  assert.equal(texts(ended)[0], "-# PLAYBACK ENDED\nLast played: [Song 1](https://youtu.be/1)\n-# Use /play to start again.");

  const long = queue({ songs: Array.from({ length: 30 }, (_, n) => song(n, { name: "x".repeat(200), url: `https://e.example/${"y".repeat(250)}` })) });
  check(player.buildQueueList({}, long), { flags: false });
  check(player.buildPlayer({}, long), { flags: false });
});

test("a missing picture file means no picture", () => {
  cards.has = realHas;
  assert.equal(cards.picture("not-there.jpg"), null);
  assert.deepEqual(pictures(cards.payload(cards.card({ picture: "not-there.jpg", parts: ["x"] }))), []);
  cards.has = () => true;
});

test("music replies, and turning the Searching... reply into a card", async () => {
  const queued = check(music.message("add", "queue_mint", "**Queued • x**", { thumbnail: "https://e.example/t.jpg" }));
  assert.equal(json(queued)[0].accent_color, COLOUR.mint);
  assert.equal(json(queued)[0].components[0].accessory.media.url, "https://e.example/t.jpg");

  const edits = [];
  await announce({}, { metadata: { interaction: { editReply: async (m) => edits.push(m) } } }, queued);
  assert.equal(edits[0].content, null);
  assert.deepEqual(edits[0].embeds, []);
  assert.ok(edits[0].flags & V2);
  const sent = [];
  await announce({ textChannel: { send: async (m) => sent.push(m) } }, {}, queued);
  check(sent[0]);
  assert.equal("content" in sent[0], false);
});

test("the edit payload is what discord.js sends to turn an old message into a card", () => {
  const { MessagePayload } = require("discord.js");
  const target = { client: { options: {} } };
  const { body } = new MessagePayload(target, cards.asEdit(cards.payload(cards.card({ parts: ["hi"] })))).resolveBody();
  assert.equal(body.content, "");
  assert.deepEqual(body.embeds, []);
  assert.equal(body.flags, V2);
  assert.deepEqual(body.allowed_mentions, { parse: [] });
});

test("banada cards: hatch, growing up, announcements, server", () => {
  const fox = { friend: "Sam", buddy: "Pixel", species: "arctic fox", color: "cyan", picture: "fox-cyan-mint", count: 6 };
  const hatched = check(cards.payload(service.hatchCard(service.parseHatch(fox))));
  assert.deepEqual(pictures(hatched), [`${cards.CARDS_URL}buddies/fox-cyan-1.webp`]);
  for (const [species, names] of Object.entries(stages))
    names.forEach((name, i) => {
      const n = service.parseBuddyNews({ ...fox, picture: `${species}-mint-cyan`, stage: { name } });
      assert.deepEqual(pictures(check(cards.payload(service.buddyNewsCard(n)))), [`${cards.CARDS_URL}buddies/${species}-mint-${i + 1}.webp`]);
    });
  for (const body of [{ ...fox, stage: { name: "Kit" }, picture: "unicorn-cyan-mint" }, { ...fox, stage: { name: "Ancient" } }])
    assert.deepEqual(pictures(cards.payload(service.buddyNewsCard(service.parseBuddyNews(body)))), []);

  const big = service.parseAnnouncement({ pack: "p".repeat(100), version: "v".repeat(40), game: "g".repeat(100), notes: "@everyone ".repeat(500) });
  const pinged = service.announcementMessage(big, "900000000000000001");
  assert.ok(texts(pinged).join("").length <= 4000);
  assert.equal(texts(pinged)[0], "<@&900000000000000001>");
  assert.deepEqual(pinged.allowedMentions, { parse: [], roles: ["900000000000000001"] });
  check(service.announcementMessage(big, null));
  check(service.announcementMessage({ ...big, test: true }, "900000000000000001"));

  const now = 1_000_000_000;
  const look = (status) => check(cards.payload(service.serverCard(service.describeStatus(status, now))));
  const online = look({ online: true, players: ["Sam", "Max"], max: 20, version: "26.4", address: "play.example.com", at: now });
  assert.equal(json(online)[0].accent_color, COLOUR.mint);
  assert.equal(pictures(online).length, 1);
  assert.deepEqual(texts(online), ["### 🟢 The Minecraft server is online", "2 of 20 playing: Sam, Max", "-# Version: 26.4\n-# Address: `play.example.com`"]);
  for (const [status, colour] of [[{ online: false, at: now }, COLOUR.coral], [null, COLOUR.amber]]) {
    assert.equal(json(look(status))[0].accent_color, colour);
    assert.deepEqual(pictures(look(status)), []);
  }
});

test("game night: the sentences Banada Admin sends (admin/src/discord.rs night_text)", () => {
  const card = (words) => check(cards.payload(service.nightCard(words)));
  const tail = "Open Banada, go to Mr. Walrus's game room, pull up a chair and vote.";
  for (const words of [
    `Game night! Pixel (Sam) is setting the table for <t:1:F>, <t:1:R>. ${tail}`,
    `Game night! A friend moved it to <t:1:F>, <t:1:R>. ${tail}`,
  ]) {
    const called = card(words);
    assert.deepEqual(pictures(called), [`${cards.CARDS_URL}night.jpg`]);
    assert.deepEqual(texts(called), ["### Game night!", words.slice("Game night! ".length)]);
  }
  for (const head of [
    "Biscuit (Max) won game night at Igloo 21 and wears the Night Crown until the next one.",
    "Biscuit and Pixel share the Night Crown after Igloo Hold'em.",
  ]) {
    const won = card(`${head} At the table: Pixel, Biscuit.`);
    assert.deepEqual(pictures(won), [`${cards.CARDS_URL}won.jpg`]);
    assert.deepEqual(texts(won), [`👑 **${head}**`, "-# At the table: Pixel, Biscuit."]);
  }
  const off = card("Game night on <t:1:F> is off. Pixel is putting the chairs away.");
  assert.deepEqual(pictures(off), []);
  assert.deepEqual(texts(off), ["Game night on <t:1:F> is off. Pixel is putting the chairs away."]);
});

test("rank card and the plain leaderboard", async () => {
  const rank = (xp, locked) => check(levels.rankCard({ name: "Sam_*", avatar: "https://e.example/a.png", progress: formula.progress(xp), rank: "#2 of 9", locked }));
  assert.match(texts(rank(7215, true)).join("\n"), /▰+▱+ [\d,]+ \/ [\d,]+ XP[\s\S]*locked on this server/);
  assert.match(texts(rank(formula.MAX_XP, false)).join("\n"), /Max level reached/);

  const guild = { id: "g", name: "G" };
  for (const [i, u] of ["1", "2", "3", "4"].entries()) boards.stats.add("g", u, "messages", 10 - i, fmt.dayStart());
  const board = { kind: "messages", timeframe: "alltime", script: null };
  const plain = check(await leaderboards.payload(guild, { id: "c" }, board));
  assert.match(texts(plain)[1], /^🥇 <@1> · \*\*10 messages\*\*\n🥈/);
  assert.equal(texts(plain)[2], "`#4` <@4> · **7 messages**");
  boards.boards.setEmote("g", "messages", 2, "⭐");
  const custom = await leaderboards.payload(guild, { id: "c" }, board);
  assert.match(custom.embeds[0].data.description, /⭐ <@2>/);
  boards.boards.setEmote("g", "messages", 2, null);
  const worded = await leaderboards.payload(guild, { id: "c" }, { ...board, script: "{user} {value}" });
  assert.equal(worded.flags, undefined);
});

test("a board's message survives switching between the card and an ordinary one", async () => {
  let message = { id: "old", flags: 0 };
  const log = [];
  const channel = {
    id: "c",
    isTextBased: () => true,
    send: async (body) => ((message = { id: `new${log.length}`, flags: body.flags ?? 0 }), log.push(["send", body]), message),
    messages: {
      edit: async (id, body) => {
        // Discord refuses to drop the V2 flag from a message.
        if (message.flags & V2 && !body.flags) throw Object.assign(new Error("Invalid Form Body"), { code: 50035 });
        message.flags = body.flags ?? 0;
        log.push(["edit", body]);
      },
      fetch: async () => ({ flags: { has: (f) => Boolean(message.flags & f) } }),
      delete: async (id) => log.push(["delete", id]),
    },
  };
  const guild = { id: "g2", name: "G", channels: { fetch: async () => channel } };
  const client = { guilds: { cache: new Map([["g2", guild]]) } };
  boards.boards.upsertChannel("g2", "messages", "alltime", "c");
  boards.boards.setMessage("g2", "messages", "alltime", "old");
  const refresh = () => leaderboards.refresh(client, "g2", "messages", "alltime");

  await refresh(); // ordinary message -> card, in place
  assert.equal(log[0][0], "edit");
  assert.equal(log[0][1].content, null);
  assert.deepEqual(log[0][1].embeds, []);
  boards.boards.setScript("g2", "messages", "alltime", "{user} {value}");
  await refresh(); // card -> ordinary message: posted again
  assert.deepEqual(log.slice(1).map((l) => l[0]), ["send", "delete"]);
  assert.equal(boards.boards.get("g2", "messages", "alltime").message_id, "new1");
});

test("help lists every command, a group at a time", () => {
  const client = { commands: new Collection() };
  const log = console.log;
  console.log = () => {};
  require("../handlers/commands")(client);
  console.log = log;

  const all = help.pages(client);
  assert.ok(all.length <= 25);
  assert.equal(all[0].key, "music");
  assert.deepEqual(all.flatMap((p) => p.commands.map((c) => c.name)).sort(), [...client.commands.keys()].sort());
  const known = new Map([...client.commands.keys()].map((n) => [n, "123456789012345678"]));
  for (const page of all) {
    const message = check(help.helpMessage(client, "1", { value: page.value, ids: known }));
    for (const command of page.commands) assert.ok(texts(message)[1].includes(command.description), command.name);
  }
  const first = texts(help.helpMessage(client, "1", { ids: known }))[1].split("\n")[0];
  assert.equal(first, "▶️  </play:123456789012345678>  Play a song from any type of media");
  assert.ok(all.some((p) => p.key === "staff" && p.commands.some((c) => c.name === "kick")));
});

test("another person's pick in /help gets their own copy", async () => {
  const client = { commands: new Collection([["help", require("../features/general/commands/help")]]) };
  const got = [];
  const click = (id) => ({ user: { id }, values: ["server:1"], update: async (m) => got.push(["update", m]), reply: async (m) => got.push(["reply", m]) });
  await help.onSelect(click("1"), client, ["1"]);
  await help.onSelect(click("2"), client, ["1"]);
  assert.deepEqual(got.map((g) => g[0]), ["update", "reply"]);
  assert.ok(got[1][1].flags & MessageFlags.Ephemeral);
  assert.equal(flatten(json(got[1][1])).find((c) => c.custom_id).custom_id, "help:2");
});

test("with the emojis: bar pieces, mentions, and one missing piece means the text bar", async () => {
  await uploadEmojis((name) => name === "bb_bar_violet_knob_end");
  assert.equal(icons.bar(0.5, "violet"), null);
  const pieces = (ratio) => [...icons.bar(ratio, "cyan", 4).matchAll(/<:bb_bar_([a-z_]+):\d+>/g)].map((m) => m[1]);
  assert.deepEqual(pieces(0), ["cyan_knob_start", "empty", "empty", "empty_end"]);
  assert.deepEqual(pieces(0.5), ["cyan_start", "cyan_fill", "cyan_knob", "empty_end"]);
  assert.deepEqual(pieces(1), ["cyan_start", "cyan_fill", "cyan_fill", "cyan_knob_end"]);
  assert.match(icons.text("playing"), /^<a:bb_playing:\d+>$/);
  assert.equal(icons.get("previous_cyan").name, "np_previous"); // white one until the tinted one is there
  assert.equal(icons.get("skip_cyan").name, "bb_skip_cyan");

  const playing = check(player.buildPlayer({}, queue()), { flags: false });
  assert.match(texts(playing)[1], /^(<:bb_bar_[a-z_]+:\d+>){12}\n-# 01:24 \/ 03:48 {2}• {2}Volume 100%/);
  const long = queue({ songs: Array.from({ length: 30 }, (_, n) => song(n, { name: "x".repeat(200) })) });
  check(player.buildPlayer({}, long), { flags: false });
});
