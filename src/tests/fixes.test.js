const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "banada-fixes-"));
process.env.DATA_DIR = dir;

const db = require("../core/db");
const scheduler = require("../core/scheduler");
require("../core/punish");
const { backup, KEEP_DAYS } = require("../core/backup");
const guard = require("../core/guard");

test("an expired punishment that fails is kept and tried again", async () => {
  const client = {
    guilds: { cache: new Map([["g", { id: "g", members: { fetch: async () => { throw new Error("503"); } } }]]) },
  };
  scheduler.schedule("core:unpunish", Date.now() - 1, { guildId: "g", userId: "u", kind: "unmute" }, { guildId: "g", key: "g:u:mute" });
  await scheduler.tick(client);
  const [job] = scheduler.list("core:unpunish", "g");
  assert.ok(job.run_at > Date.now());
  assert.equal(job.payload.tries, 1);

  // Once Discord says the member has left, there is nothing left to do.
  client.guilds.cache.get("g").members.fetch = async () => { throw Object.assign(new Error("gone"), { code: 10007 }); };
  db.run("UPDATE scheduled_jobs SET run_at = 0 WHERE id = ?", job.id);
  await scheduler.tick(client);
  assert.equal(scheduler.list("core:unpunish", "g").length, 0);
});

test("roles change one at a time", async () => {
  const calls = [];
  const member = { roles: { add: async (id) => calls.push(["+", id]), remove: async (id) => calls.push(["-", id]) } };
  await guard.addRoles(member, ["a", "b"]);
  await guard.removeRoles(member, ["c"]);
  assert.deepEqual(calls, [["+", "a"], ["+", "b"], ["-", "c"]]);
});

test("backup makes one set a day and keeps the newest", () => {
  const out = path.join(dir, "out");
  fs.writeFileSync(path.join(dir, "settings.json"), "{}");
  const start = Date.UTC(2026, 0, 1, 12);
  for (let i = 0; i < KEEP_DAYS + 3; i++) assert.ok(backup({ dir: out, now: new Date(start + i * 86400e3) }));
  assert.equal(backup({ dir: out, now: new Date(start + (KEEP_DAYS + 2) * 86400e3) }), null);
  const days = fs.readdirSync(out).filter((name) => name !== ".gitignore").sort();
  assert.equal(days.length, KEEP_DAYS);
  assert.equal(days[0], "2026-01-04");
  assert.deepEqual(fs.readdirSync(path.join(out, days[0])).sort(), ["bot.db", "settings.json"]);
});
