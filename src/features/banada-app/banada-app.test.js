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
