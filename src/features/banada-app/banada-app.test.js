const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "banada-app-test-"));
delete process.env.BANADA_TOKEN;
const service = require("./service");
const cards = require("../../core/cards");

// The pictures are pretended to be there, so these don't depend on the files.
cards.has = () => true;

/** What a card says and shows. */
function read(card) {
  const out = { texts: [], pictures: [], thumbnails: [] };
  const walk = (c) => {
    if (c.content !== undefined) out.texts.push(c.content);
    for (const item of c.items ?? []) out.pictures.push(item.media.url);
    if (c.accessory) out.thumbnails.push(c.accessory.media.url);
    for (const child of c.components ?? []) walk(child);
  };
  const json = typeof card.toJSON === "function" ? card.toJSON() : card;
  walk(json);
  return { ...out, text: out.texts.join("\n"), colour: json.accent_color };
}
const sentText = (message) => message.components.map((c) => read(c).text).join("\n");

test("announcements are checked and trimmed", () => {
  assert.throws(() => service.parseAnnouncement({}), /pack is missing/);
  const a = service.parseAnnouncement({ pack: "  Minecraft ", version: "1.0.14", notes: "x".repeat(5000), kind: "nope" });
  assert.equal(a.pack, "Minecraft");
  assert.equal(a.kind, "mods");
  assert.equal(a.notes.length, 3500);
  assert.equal(a.test, false);
  const card = read(service.announcementCard(service.parseAnnouncement({ pack: "Minecraft", version: "2", kind: "minecraft", notes: "Added Create" })));
  assert.equal(card.texts[0], "## Minecraft 2 is out");
  assert.equal(card.texts[1], "Added Create");
  assert.match(card.texts.at(-1), /^-# Banada • <t:\d+:f>$/);
});

test("a new buddy is welcomed without pinging anyone", async () => {
  assert.throws(() => service.parseHatch({ buddy: "Pixel" }), /species is missing/);
  const say = (body) => read(service.hatchCard(service.parseHatch(body)));
  const fox = { friend: "Sam", buddy: "Pixel", species: "arctic fox", color: "violet", count: 5 };
  assert.equal(
    say(fox).texts[0],
    "Sam just moved in, and a violet arctic fox followed them. Its name is **Pixel**. That makes 5 buddies in the igloo."
  );
  assert.doesNotMatch(say(fox).text, /#{2,3} /);
  assert.match(say({ ...fox, friend: "", color: "amber", count: 1 }).text, /^A new friend .* an amber arctic fox .* first buddy/);
  assert.match(say({ ...fox, aura: "Night curtain" }).text, /\*\*Pixel\*\*\. Its aura: \*\*Night curtain\*\*\. That makes 5/);
  // Nobody's is rarer than another's.
  assert.doesNotMatch(say({ ...fox, aurora: true }).text, /#{2,3} /);

  let sent;
  const channel = { isTextBased: () => true, send: async (m) => ((sent = m), { id: "9" }) };
  const client = { channels: { fetch: async () => channel } };
  await assert.rejects(service.hatch(client, fox), /No updates channel yet/);
  service.setChannel("123456789012345678", null);
  assert.deepEqual(await service.hatch(client, { ...fox, buddy: "@everyone" }), { ok: true, messageId: "9" });
  assert.deepEqual(sent.allowedMentions, { parse: [] });
  await service.announce(client, { pack: "Minecraft" });
  assert.match(sentText(sent), /Minecraft is out/);
  service.setChannel(null, null);
});

test("a buddy that grew up or achieved something is told without pinging anyone", async () => {
  assert.throws(() => service.parseBuddyNews({ buddy: "Pixel" }), /missing/);
  const say = (body) => read(service.buddyNewsCard(service.parseBuddyNews(body)));
  const fox = { friend: "Sam", buddy: "Pixel", species: "arctic fox", color: "violet", picture: "fox-violet-amber" };
  const handy = { name: "Handy", how: "Used three different tools" };
  const grew = say({ ...fox, stage: { name: "Elder Fox", how: "Its aura burns brighter." } });
  assert.equal(grew.texts[0], "### Pixel grew up!\nSam's violet arctic fox **Pixel** is an **Elder Fox** now. Its aura burns brighter.");
  assert.match(grew.pictures[0], /cards\/buddies\/fox-violet-4\.webp$/);
  assert.deepEqual(grew.thumbnails, []);
  assert.equal(grew.colour, cards.COLOURS.amber);
  // An older server's name for it.
  const older = say({ ...fox, stage: { name: "Elder fox", how: "Its aura burns brighter." } });
  assert.deepEqual([older.texts, older.pictures], [grew.texts, grew.pictures]);
  // An unknown stage: the small drawing instead of a picture.
  const odd = say({ ...fox, stage: { name: "Elder" } });
  assert.deepEqual(odd.pictures, []);
  assert.match(odd.thumbnails[0], /assets\/buddies\/3d\/fox-violet-amber\.png$/);
  const one = say({ ...fox, picture: "../../x", achievements: [handy] });
  assert.deepEqual(one.pictures, []);
  assert.deepEqual(one.thumbnails, []);
  assert.equal(one.texts[0], "Sam's violet arctic fox **Pixel** earned an achievement:\n🏅 **Handy** · Used three different tools");
  const earned = say({ ...fox, achievements: [handy] });
  assert.deepEqual(earned.pictures, []);
  assert.equal(earned.thumbnails.length, 1);
  assert.match(say({ ...fox, stage: { name: "Grown fox" }, achievements: [handy, handy] }).text, /It also earned 2 achievements/);

  let sent;
  const channel = { isTextBased: () => true, send: async (m) => ((sent = m), { id: "9" }) };
  const client = { channels: { fetch: async () => channel } };
  service.setChannel("123456789012345678", null);
  assert.deepEqual(await service.buddyNews(client, { ...fox, buddy: "@everyone", achievements: [handy] }), { ok: true, messageId: "9" });
  assert.deepEqual(sent.allowedMentions, { parse: [] });
  service.setChannel(null, null);
});

test("the link token is made once and kept", () => {
  const a = service.linkToken({});
  assert.ok(a.length >= 24);
  assert.equal(service.linkToken({}), a);
  assert.equal(service.linkToken({ BANADA_TOKEN: "fromconfig" }), "fromconfig");
});

test("channel settings only keep real ids", () => {
  service.setChannel("123456789012345678", "not-a-role");
  assert.deepEqual(service.settings(), { channelId: "123456789012345678", roleId: null });
  service.setChannel(null, null);
  assert.equal(service.settings().channelId, null);
});

test("server status reads plainly and goes stale", () => {
  const now = 1_000_000_000;
  assert.equal(service.describeStatus(null, now).state, "unknown");
  service.setStatus({ online: true, players: ["Steve", "", "Alex"], max: 10, name: "Dirt Town", version: "1.21.1" }, now);
  const s = service.describeStatus(service.currentStatus(), now + 1000);
  assert.equal(s.state, "online");
  assert.match(s.title, /Dirt Town is online/);
  assert.equal(s.lines[0], "2 of 10 playing: Steve, Alex");
  assert.equal(service.describeStatus(service.currentStatus(), now + service.STATUS_STALE_MS + 1).state, "unknown");
  service.setStatus({ online: false }, now);
  assert.equal(service.describeStatus(service.currentStatus(), now).state, "offline");
  service.setStatus({ online: true, players: [] }, now);
  assert.equal(service.describeStatus(service.currentStatus(), now).lines[0], "Nobody is playing right now.");
});

test("alerts are capped per hour", () => {
  assert.throws(() => service.parseAlert({}), /title is missing/);
  const t = 5_000_000_000;
  let allowed = 0;
  for (let i = 0; i < 30; i++) if (service.alertAllowed(t + i)) allowed++;
  assert.equal(allowed, 20);
  assert.equal(service.alertAllowed(t + 3600_001 + 30), true);
});

test("only members of the owner's server are members", async () => {
  const ID = "123456789012345678";
  const discordError = (code) => Object.assign(new Error("x"), { code });
  const guild = (ownerId, fetch) => ({ id: "900", ownerId, members: { fetch } });
  const asked = [];
  // The member's role cache holds @everyone too, under the server's own id.
  const found = { roles: { cache: new Map([["900", {}], ["901", {}], ["902", {}]]) } };
  const mine = guild("1", async (q) => (asked.push(q), found));
  const other = guild("2", async () => found);
  const client = (guilds, channel = null) => ({
    guilds: { cache: new Map(guilds.map((g, i) => [i, g])) },
    channels: { fetch: async () => channel },
  });

  assert.deepEqual(await service.member(client([other, mine]), ID, "1"), { member: true, roles: ["901", "902"] });
  assert.deepEqual(asked, [{ user: ID, force: true }]);
  // Being in some other server the bot is in doesn't count.
  await assert.rejects(service.member(client([other]), ID, "1"), /which server is yours/);
  await assert.rejects(service.member(client([mine]), "me", "1"), /isn't a Discord user/);

  // The updates channel's server wins; "unknown member" is a no, trouble is no answer.
  service.setChannel("223456789012345678", null);
  const says = (code) => ({ guild: guild("9", async () => { throw discordError(code); }) });
  assert.deepEqual(await service.member(client([mine], says(10007)), ID, "1"), { member: false });
  assert.deepEqual(await service.member(client([mine], says(10013)), ID, "1"), { member: false });
  await assert.rejects(service.member(client([mine], says(500)), ID, "1"), /didn't say/);
  service.setChannel(null, null);
});

test("a new Banada is announced as the app, not as a pack", () => {
  const a = service.parseAnnouncement({ pack: "Banada", version: "0.21.0", kind: "app", notes: "- A shorter sidebar." });
  assert.equal(a.kind, "app");
  const card = read(service.announcementCard(a));
  assert.equal(card.texts[0], "## Banada 0.21.0 is out");
  assert.match(card.text, /A shorter sidebar/);
  assert.match(card.text, /offers the new version/);
  assert.doesNotMatch(card.text, /press \*\*Update\*\*/);
});

test("the server's roles are listed highest first, marked when members can take them", async () => {
  const G = "900000000000000001";
  const id = (n) => `90000000000000001${n}`;
  const role = (roleId, rawPosition, extra = {}) => [roleId, { id: roleId, name: `r${rawPosition}`, rawPosition, hexColor: "#112233", managed: false, ...extra }];
  const all = new Map([role(G, 0), role(id(1), 1), role(id(2), 9, { managed: true }), ...[3, 4, 5, 6, 7, 8].map((n) => role(id(n), n))]);
  const guild = { id: G, ownerId: "1", roles: { fetch: async () => all } };
  const client = { guilds: { cache: new Map([[G, guild]]) }, channels: { fetch: async () => null } };

  // One role through each way a member can take one; 1 is left to the staff.
  const autorole = require("../autorole/db");
  autorole.join.add(G, id(3));
  const levels = require("../levels/db");
  levels.setLevelRole(G, 5, id(4));
  levels.updateConfig(G, { enabled: true });
  require("../autoresponder/db").setTriggerRole(G, "hi", id(5), "add", true);
  require("../autoresponder/db").setTriggerRole(G, "bye", id(1), "remove", true);
  require("../voicemaster/db").setConfig(G, { join_role_id: id(6) });
  require("../boosterrole/db").settings.set(G, "award_role_id", id(7));
  autorole.button.replace(G, "m1", [{ channel_id: "c", idx: 1, role_id: id(8), label: null, emoji: null, style: 1 }]);

  const list = await service.roles(client, "1");
  assert.deepEqual(list.map((r) => r.name), ["r8", "r7", "r6", "r5", "r4", "r3", "r1"]);
  assert.deepEqual(list.filter((r) => !r.selfAssign).map((r) => r.id), [id(1)]);
  assert.deepEqual(list.at(-1), { id: id(1), name: "r1", color: "#112233", selfAssign: false });

  guild.roles.fetch = async () => Promise.reject(new Error("x"));
  await assert.rejects(service.roles(client, "1"), /didn't say/);
  await assert.rejects(service.roles({ ...client, guilds: { cache: new Map() } }, "1"), /which server is yours/);
});

test("Play in voice joins the member's channel, then jumps to where they were", async () => {
  const ID = "123456789012345678";
  const G = "900000000000000002";
  const sought = [];
  const played = [];
  let queue = null;
  let allowed = true;
  const channel = { id: "v1", name: "Lounge", guild: { id: G }, permissionsFor: () => ({ has: () => allowed }), send: async () => {} };
  const voice = new Map([[ID, { channel }]]);
  const guild = {
    id: G,
    ownerId: "1",
    voiceStates: { cache: voice },
    members: { me: { id: "bot", voice: {} }, fetch: async (id) => ({ id, guild, permissions: { has: () => false }, roles: { cache: new Map() } }) },
  };
  const client = {
    guilds: { cache: new Map([[G, guild]]) },
    channels: { fetch: async () => null },
    distube: {
      getQueue: () => queue,
      play: async (where, query, options) => {
        played.push([where.id, query]);
        queue ??= { voiceChannel: where, songs: [], seek: async (s) => sought.push(s) };
        queue.songs.push({ duration: 200, metadata: options.metadata });
      },
    },
  };
  const press = (extra = {}) => service.play(client, { discordId: ID, title: "Night Drive", artist: "The Floes", position: 61.4, ...extra }, "1");
  const settle = () => new Promise((done) => setImmediate(done));

  assert.deepEqual(await press(), { result: "playing", channel: "Lounge" });
  await settle();
  assert.deepEqual(played, [["v1", "The Floes Night Drive"]]);
  assert.deepEqual(sought, [61]);
  // With music already on, it waits its turn and nothing jumps.
  assert.deepEqual(await press(), { result: "queued", channel: "Lounge" });
  await settle();
  assert.deepEqual(sought, [61]);
  // Two presses before the bot has joined: the second waits its turn.
  queue = null;
  const both = await Promise.all([press(), press()]);
  assert.deepEqual(both.map((a) => a.result), ["playing", "queued"]);
  await settle();
  assert.deepEqual(sought, [61, 61]);
  // Someone /ignore'd can't get round it through the app.
  require("../../core/access").setIgnored(G, ID, "member", true);
  assert.deepEqual(await press(), { result: "no_access" });
  require("../../core/access").setIgnored(G, ID, "member", false);
  // Music on in another channel, no permission, not in voice at all.
  queue.voiceChannel = { id: "v2" };
  assert.deepEqual(await press(), { result: "busy" });
  queue = null;
  allowed = false;
  assert.deepEqual(await press(), { result: "no_access" });
  voice.clear();
  assert.deepEqual(await press(), { result: "not_in_voice" });
  // Always a search, never a link.
  const { isURL } = require("distube");
  for (const title of ["https://example.com/x", "http:127.0.0.1:3000/api", "https:/host/x", "http:\\\\localhost"])
    assert.equal(isURL(service.parsePlay({ discordId: ID, title }).query), false, title);
  assert.throws(() => service.parsePlay({ discordId: ID, title: " " }), /title is missing/);
  assert.throws(() => service.parsePlay({ discordId: "me", title: "x" }), /isn't a Discord user/);
});

test("the panel sets where updates go, only to a channel it can post in with a role from that server", async () => {
  const { ChannelType } = require("discord.js");
  const guild = { id: "900000000000000000", members: { me: {} }, roles: { cache: new Set(["900000000000000001", "900000000000000000"]) } };
  let can = true;
  const channel = { id: "123456789012345678", name: "updates", type: ChannelType.GuildText, guild, permissionsFor: () => ({ has: () => can }) };
  const client = { channels: { fetch: async (id) => (id === channel.id ? channel : null) } };

  await assert.rejects(service.updateSettings(client, { channelId: "223456789012345678" }), /text channel/);
  await assert.rejects(service.updateSettings(client, { channelId: channel.id, roleId: guild.id }), /role/);
  await assert.rejects(service.updateSettings(client, { channelId: channel.id, roleId: "900000000000000009" }), /role/);
  can = false;
  await assert.rejects(service.updateSettings(client, { channelId: channel.id }), /can't post/);
  can = true;
  assert.deepEqual(await service.updateSettings(client, { channelId: channel.id, roleId: "900000000000000001" }), {
    channelId: channel.id,
    roleId: "900000000000000001",
  });
  assert.deepEqual(await service.updateSettings(client, { channelId: "" }), { channelId: null, roleId: null });
});

test("game night posts ping nobody and only change the bot's own post", async () => {
  const sent = [];
  const edited = [];
  const old = { id: "222222222222222222", author: { id: "bot" }, edit: async (m) => edited.push(m) };
  const channel = {
    isTextBased: () => true,
    send: async (m) => (sent.push(m), { id: "333333333333333333" }),
    messages: { fetch: async (id) => (id === old.id ? old : null) },
  };
  const client = { user: { id: "bot" }, channels: { fetch: async () => channel } };
  service.setChannel("123456789012345678", null);
  await assert.rejects(service.night(client, {}), /missing/);
  assert.deepEqual(await service.night(client, { text: "Game night! @everyone" }), { ok: true, messageId: "333333333333333333" });
  assert.deepEqual(sent[0].allowedMentions, { parse: [] });
  assert.equal((await service.night(client, { text: "moved", edit: old.id })).messageId, old.id);
  assert.equal(edited[0].content, null);
  assert.deepEqual(edited[0].embeds, []);
  assert.equal(sentText(edited[0]), "moved");
  await service.night(client, { text: "gone", edit: "444444444444444444" });
  assert.equal(sent.length, 2);
  service.setChannel(null, null);
});

test("the member list leaves bots out, and says so when Discord won't give it", async () => {
  const person = (id, bot) => ({ id, user: { username: `u${id}`, bot }, displayName: `D${id}`, joinedTimestamp: 5000 });
  let fail = false;
  const all = new Map([["1", person("1", false)], ["2", person("2", true)]]);
  const fetch = async () => {
    if (fail) throw new Error("rate limited");
    return all;
  };
  const guild = { ownerId: "9", memberCount: 2, members: { cache: new Map(), fetch } };
  const client = { channels: { fetch: async () => null }, guilds: { cache: new Map([["g", guild]]) } };
  service.setChannel(null, null);
  const want = [{ id: "1", username: "u1", name: "D1", joined: 5 }];
  assert.deepEqual(await service.members(client, "9"), want);
  fail = true;
  await assert.rejects(service.members(client, "9"), /Try again/);
  guild.members.cache = all;
  assert.deepEqual(await service.members(client, "9"), want);
});

test("every word of a stage's name has its capital", () => {
  for (const names of Object.values(require("./stages.json"))) {
    assert.equal(names.length, 4);
    for (const name of names) assert.ok(name.split(" ").every((word) => /^[A-Z]/.test(word)), name);
  }
});
