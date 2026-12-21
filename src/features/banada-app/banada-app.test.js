const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "banada-app-test-"));
delete process.env.BANADA_TOKEN;
const service = require("./service");

test("announcements are checked and trimmed", () => {
  assert.throws(() => service.parseAnnouncement({}), /pack is missing/);
  const a = service.parseAnnouncement({ pack: "  Minecraft ", version: "1.0.14", notes: "x".repeat(5000), kind: "nope" });
  assert.equal(a.pack, "Minecraft");
  assert.equal(a.kind, "mods");
  assert.equal(a.notes.length, 3500);
  assert.equal(a.test, false);
  const embed = service.announcementEmbed(service.parseAnnouncement({ pack: "Minecraft", version: "2", kind: "minecraft", notes: "Added Create" }), "22D3EE").toJSON();
  assert.match(embed.title, /Minecraft 2 is out/);
  assert.match(embed.description, /Added Create/);
});

test("a new buddy is welcomed without pinging anyone", async () => {
  assert.throws(() => service.parseHatch({ buddy: "Pixel" }), /species is missing/);
  const say = (body) => service.hatchEmbed(service.parseHatch(body)).toJSON();
  const fox = { friend: "Sam", buddy: "Pixel", species: "arctic fox", color: "violet", count: 5 };
  assert.equal(
    say(fox).description,
    "Sam just moved in, and a violet arctic fox followed them. Its name is **Pixel**. That makes 5 buddies in the igloo."
  );
  assert.equal(say(fox).title, undefined);
  assert.match(say({ ...fox, friend: "", color: "amber", count: 1 }).description, /^A new friend .* an amber arctic fox .* first buddy/);
  assert.match(say({ ...fox, aura: "Night curtain" }).description, /\*\*Pixel\*\*\. Its aura: \*\*Night curtain\*\*\. That makes 5/);
  // Nobody's is rarer than another's.
  assert.equal(say({ ...fox, aurora: true }).title, undefined);

  let sent;
  const channel = { isTextBased: () => true, send: async (m) => ((sent = m), { id: "9" }) };
  const client = { channels: { fetch: async () => channel } };
  await assert.rejects(service.hatch(client, fox), /No updates channel yet/);
  service.setChannel("123456789012345678", null);
  assert.deepEqual(await service.hatch(client, { ...fox, buddy: "@everyone" }), { ok: true, messageId: "9" });
  assert.deepEqual(sent.allowedMentions, { parse: [] });
  await service.announce(client, { pack: "Minecraft" });
  assert.match(sent.embeds[0].toJSON().title, /Minecraft is out/);
  service.setChannel(null, null);
});

test("a buddy that grew up or achieved something is told without pinging anyone", async () => {
  assert.throws(() => service.parseBuddyNews({ buddy: "Pixel" }), /missing/);
  const say = (body) => service.buddyNewsEmbed(service.parseBuddyNews(body)).toJSON();
  const fox = { friend: "Sam", buddy: "Pixel", species: "arctic fox", color: "violet", picture: "fox-violet-amber" };
  const handy = { name: "Handy", how: "Used three different tools" };
  const grew = say({ ...fox, stage: { name: "Elder", how: "Its aura burns brighter." } });
  assert.match(grew.title, /Pixel grew up!/);
  assert.equal(grew.description, "Sam's violet arctic fox **Pixel** is an **Elder** now. Its aura burns brighter.");
  assert.match(grew.thumbnail.url, /assets\/buddies\/fox-violet-amber\.png$/);
  const one = say({ ...fox, picture: "../../x", achievements: [handy] });
  assert.equal(one.title, undefined);
  assert.equal(one.thumbnail, undefined);
  assert.equal(one.description, "Sam's violet arctic fox **Pixel** earned an achievement:\n🏅 **Handy** · Used three different tools");
  assert.match(say({ ...fox, stage: { name: "Grown" }, achievements: [handy, handy] }).description, /It also earned 2 achievements/);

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
  const guild = (ownerId, fetch) => ({ ownerId, members: { fetch } });
  const asked = [];
  const mine = guild("1", async (q) => (asked.push(q), {}));
  const other = guild("2", async () => ({}));
  const client = (guilds, channel = null) => ({
    guilds: { cache: new Map(guilds.map((g, i) => [i, g])) },
    channels: { fetch: async () => channel },
  });

  assert.deepEqual(await service.member(client([other, mine]), ID, "1"), { member: true });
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
  const embed = service.announcementEmbed(a, "22D3EE").toJSON();
  assert.equal(embed.title, "🎉 Banada 0.21.0 is out");
  assert.match(embed.description, /A shorter sidebar/);
  assert.match(embed.description, /offers the new version/);
  assert.doesNotMatch(embed.description, /press \*\*Update\*\*/);
});
