const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "banada-helper-test-"));
const { PermissionFlagsBits: P, PermissionsBitField } = require("discord.js");
const store = require("../../utils/store");
const service = require("./service");
const helper = require("./helper");

const G = "900000000000000000";
const OWNER = "100000000000000001";
const HELPER = "100000000000000002";
const ROLE = "900000000000000005";
const friend = (n) => `20000000000000000${n}`;

let now, timers, world;
helper.clock.now = () => now;
helper.clock.setTimeout = (fn, ms) => timers.push({ fn, at: now + ms });

const settle = () => new Promise((done) => setImmediate(done));
async function pass(ms) {
  now += ms;
  for (const t of timers.splice(0)) (t.at <= now ? void t.fn() : timers.push(t));
  for (let i = 0; i < 5; i++) await settle();
}

/** A fake Discord: a server with the owner, the helper and some friends. */
function discord() {
  const dms = [];
  const given = [];
  const role = { id: ROLE, managed: false, position: 1, permissions: new PermissionsBitField(0n) };
  const members = new Map();
  const member = (id) => {
    const cache = new Map();
    return {
      id,
      roles: { cache, add: async (r, reason) => { if (world.addFails) throw new Error("no"); given.push({ id, role: r.id, reason }); cache.set(r.id, r); } },
    };
  };
  for (const id of [OWNER, HELPER, ...[1, 2, 3, 4, 5, 6].map(friend)]) members.set(id, member(id));
  const guild = {
    id: G,
    ownerId: OWNER,
    roles: { fetch: async () => new Map([[ROLE, role]]) },
    members: {
      fetch: async ({ user, force }) => {
        assert.equal(force, true);
        const found = members.get(user);
        if (!found) throw Object.assign(new Error("x"), { code: 10007 });
        return found;
      },
      fetchMe: async () => ({ permissions: new PermissionsBitField(world.canManage), roles: { highest: { comparePositionTo: (r) => world.myPosition - r.position } } }),
    },
  };
  const client = {
    owner: OWNER,
    guilds: { cache: new Map([[G, guild]]) },
    channels: { fetch: async () => null },
    users: {
      fetch: async (id) => ({
        displayAvatarURL: () => `https://example.test/${id}.png`,
        send: async (m) => {
          if (world.closed.has(id)) throw new Error("Cannot send messages to this user");
          dms.push({ to: id, ...m });
        },
      }),
    },
  };
  return { client, dms, given, role, members, canManage: P.ManageRoles, myPosition: 5, closed: new Set(), addFails: false };
}

const waiting = (ids, role = { id: ROLE, name: "Friend" }) =>
  ({ role, people: ids.map((id) => ({ discordId: id, name: `N${id.slice(-1)}`, username: `u${id.slice(-1)}` })) });
const tell = async (body) => {
  helper.putWaiting(world.client, body);
  await helper.idle();
};
const user = (id) => ({ id, username: id === OWNER ? "thomas" : "pal" });
const letIn = (who, target) => helper.letIn(world.client, user(who), target);
const toOwner = () => world.dms.filter((d) => d.to === OWNER).map((d) => d.content ?? d.embeds[0].data.description);
const record = () => helper.load().record;
const restart = (who = HELPER, interaction) => helper.askRestart(world.client, user(who), interaction);
const ask = async () => (await helper.getAsk(world.client)).restart;
const answer = (id, state, why) => helper.answerAsk(world.client, id, { state, why });

beforeEach(async () => {
  await helper.idle();
  now = 1_700_000_000_000;
  timers = [];
  store.write("banada-helper", {});
  world = discord();
  assert.match(await helper.setHelper(world.client, user(HELPER)), /your helper now/);
});

test("the helper is one person from the server, never a bot", async () => {
  assert.match(await helper.setHelper(world.client, { id: friend(1), bot: true }), /bot can't/);
  assert.match(await helper.setHelper(world.client, user("300000000000000000")), /aren't in your server/);
  assert.match(await helper.setHelper(world.client, user(OWNER)), /you're the owner/i);
  assert.equal(helper.load().helper, HELPER);
  await helper.setHelper(world.client, user(friend(1)));
  assert.equal(helper.allowed(world.client, HELPER), false);
  assert.match(await helper.removeHelper(world.client), /removed/);
  assert.equal(helper.allowed(world.client, friend(1)), false);
  assert.equal(helper.allowed(world.client, OWNER), true);
});

test("the commands refuse everybody else", async () => {
  const replies = [];
  const run = (name, id) => require(`./commands/${name}`).execute({ user: user(id), options: { getSubcommand: () => "show" }, editReply: async (m) => replies.push(m) }, world.client);
  await run("banada-helper", HELPER);
  assert.match(replies.pop(), /owner/);
  await run("banada-host", friend(1));
  assert.match(replies.pop(), /Only the helper/);
  assert.match(await letIn(friend(1), friend(2)), /Only the helper/);
  assert.match(await restart(friend(1)), /Only the helper/);
});

test("someone new is announced once, and again only after they stopped waiting", async () => {
  await tell(waiting([friend(1)]));
  assert.deepEqual(world.dms.map((d) => d.to), [OWNER, HELPER]);
  assert.deepEqual(world.dms[1].allowedMentions, { parse: [] });
  assert.equal(world.dms[1].components[0].components[0].data.custom_id, `bhost:ask:${friend(1)}`);
  assert.match(world.dms[1].embeds[0].data.thumbnail.url, /example\.test/);
  await tell(waiting([friend(1)]));
  assert.equal(world.dms.length, 2);
  await tell(waiting([]));
  await tell(waiting([friend(1)]));
  assert.equal(world.dms.length, 4);
});

test("more than three at once is one summary, outsiders are the owner's alone, closed DMs are fine", async () => {
  await tell(waiting([1, 2, 3, 4].map(friend)));
  assert.deepEqual(world.dms.map((d) => d.to), [OWNER, HELPER]);
  assert.match(world.dms[0].content, /4 people.*\/banada-host waiting/);
  world.dms.length = 0;
  world.members.delete(friend(5));
  await tell(waiting([friend(5)]));
  assert.deepEqual(world.dms.map((d) => d.to), [OWNER]);
  assert.deepEqual(world.dms[0].components, []);
  world.dms.length = 0;
  world.closed.add(OWNER).add(HELPER);
  await tell(waiting([friend(6)]));
  assert.deepEqual(helper.load().announced, []);
});

test("names can't format, link or ping", async () => {
  await tell({ role: null, people: [{ discordId: friend(1), name: "**[x](http://a)** <@1>\n# hi", username: "a_b_c" }] });
  const text = world.dms[0].embeds[0].data.description;
  assert.ok(!text.includes("](http") || text.includes("\\["));
  assert.ok(!/(^|[^\\])<@/.test(text));
});

test("let in gives the role and names the presser in the audit log", async () => {
  await tell(waiting([friend(1)]));
  assert.match(await letIn(HELPER, friend(1)), /is in/);
  assert.deepEqual(world.given, [{ id: friend(1), role: ROLE, reason: `Banada: let in by pal (${HELPER})` }]);
  assert.equal(record().at(-1).result, "done");
  assert.match(toOwner().at(-1), /let in u1: done/);
  assert.match(await letIn(HELPER, friend(1)), /already in/);
  assert.equal(helper.load().letIns.length, 1);
});

test("everything is checked again at the final press", async () => {
  await tell(waiting([friend(1)]));
  const refused = async (words) => {
    assert.match(await letIn(HELPER, friend(1)), words);
    assert.deepEqual(world.given, []);
    assert.deepEqual(helper.load().letIns, [], "slot given back");
  };
  await pass(15 * 60_000 + 1);
  await refused(/not on the waiting list/);
  await tell(waiting([friend(2)]));
  await refused(/not on the waiting list/);
  await tell(waiting([friend(1)], null));
  await refused(/No waiting role/);
  await tell(waiting([friend(1)]));
  for (const change of [{ managed: true }, { permissions: new PermissionsBitField(P.ManageMessages) }, { permissions: new PermissionsBitField(P.Administrator) }, { position: 5 }]) {
    const before = { ...world.role };
    Object.assign(world.role, change);
    await refused(/role/i);
    Object.assign(world.role, before);
  }
  await tell(waiting([friend(1)], { id: G, name: "@everyone" }));
  await refused(/role/);
  await tell(waiting([friend(1)]));
  world.addFails = true;
  await refused(/didn't work/);
  world.addFails = false;
  const target = world.members.get(friend(1));
  world.members.delete(friend(1));
  await refused(/aren't in the server/);
  world.members.set(friend(1), target);
  const mine = world.members.get(HELPER);
  world.members.delete(HELPER);
  await refused(/You're not in the server/);
  world.members.set(HELPER, mine);
  // Removed while Discord was still answering.
  const job = letIn(HELPER, friend(1));
  await helper.removeHelper(world.client);
  assert.match(await job, /Only the helper/);
  assert.deepEqual(world.given, []);
});

test("the helper gets 3 let-ins a day, even pressing all at once; the owner isn't limited", async () => {
  await tell(waiting([1, 2, 3, 4, 5].map(friend)));
  const all = await Promise.all([1, 1, 2, 3, 4].map((n) => letIn(HELPER, friend(n))));
  assert.equal(world.given.length, 3);
  assert.equal(all[1], "Already on it.");
  assert.match(all[4], /3 people in the last 24 hours/);
  assert.ok(record().some((r) => r.result === "refused: limit"));
  assert.ok(toOwner().some((t) => /24 hours already/.test(t)));
  assert.match(await letIn(OWNER, friend(5)), /is in/);
  await pass(24 * 3600_000 + 1);
  await tell(waiting([friend(4)]));
  assert.match(await letIn(HELPER, friend(4)), /is in/);
});

test("the Let in button asks first, then acts", async () => {
  await tell(waiting([friend(1)]));
  const said = [];
  const say = async (m) => said.push(m);
  const press = (who, ...args) => helper.onButton({ user: user(who), reply: say, update: say, editReply: say }, world.client, args);
  await press(HELPER, "ask", friend(1));
  assert.match(said.at(-1).content, /Are you sure/);
  assert.deepEqual(world.given, []);
  await press(friend(2), "yes", friend(1));
  assert.match(said.at(-1).content, /Only the helper/);
  await press(HELPER, "yes", friend(1));
  assert.match(said.at(-1).content, /is in/);
});

test("the waiting list shows at most 5 buttons", async () => {
  await tell(waiting([1, 2, 3, 4, 5, 6].map(friend)));
  const m = await helper.waitingMessage(world.client, HELPER);
  assert.equal(m.components[0].components.length, 5);
});

test("only button prefixes made for DMs work outside a server", async () => {
  const components = require("../../core/components");
  components.register("t-dm", () => {}, { dm: true });
  components.register("t-guild", () => {});
  assert.equal(components.worksInDms("t-dm:x"), true);
  assert.equal(components.worksInDms("t-guild:x"), false);
});

test("a restart is asked, answered and reported", async () => {
  const edits = [];
  await restart(HELPER, { editReply: async (m) => edits.push(m.content) });
  const { id, at } = await ask();
  assert.match(id, /^[0-9a-f]{32}$/);
  assert.equal(at, Math.floor(now / 1000));
  assert.match(toOwner().at(-1), /asked for a server restart/);
  assert.match(await restart(), /already on its way/);
  await assert.rejects(answer("f".repeat(32), "up"), /don't know/);
  await assert.rejects(answer(id, "done"), /state/);
  await assert.rejects(answer(id, "refused", "anything else"), /reason/);
  await answer(id, "restarting");
  assert.equal(await ask(), null);
  await pass(120_000);
  await answer(id, "up");
  await answer(id, "up");
  assert.deepEqual(edits, ["The server is restarting. I'll say when it's back.", "The server is back up."]);
  assert.equal(toOwner().filter((t) => /back up/.test(t)).length, 1);
});

test("no answer in 120 s says so and gives the slot back", async () => {
  await restart();
  await pass(119_000);
  assert.ok(await ask());
  await pass(1_000);
  assert.equal(await ask(), null);
  assert.equal(world.dms.find((d) => d.to === HELPER).content, helper.NO_ANSWER);
  assert.ok(toOwner().some((t) => t.includes(helper.NO_ANSWER)));
  assert.deepEqual(helper.load().restarts, []);
});

test("a refused restart gives its slot back", async () => {
  await restart();
  await answer((await ask()).id, "refused", "off");
  assert.match(world.dms.find((d) => d.to === HELPER).content, /switched off/);
  assert.deepEqual(helper.load().restarts, []);
});

test("restarts: one per 15 minutes and 4 a day, for everyone", async () => {
  const go = async (who) => {
    const words = await restart(who);
    const open = await ask();
    if (open) await answer(open.id, "up");
    return words;
  };
  assert.match(await go(HELPER), /Asked/);
  assert.match(await go(OWNER), /15 minutes/);
  for (let i = 0; i < 3; i++) {
    await pass(15 * 60_000);
    assert.match(await go(OWNER), /Asked/);
  }
  await pass(15 * 60_000);
  assert.match(await go(HELPER), /4 restarts in 24 hours/);
  assert.equal(record().at(-1).result, "refused: limit");
  await pass(24 * 3600_000);
  assert.match(await go(HELPER), /Asked/);
});

test("two restart presses at once make one ask, and removing the helper drops it", async () => {
  const [a, b] = await Promise.all([restart(), restart()]);
  assert.match(a, /Asked/);
  assert.match(b, /already/);
  const { id } = await ask();
  assert.match(await helper.removeHelper(world.client), /cancelled/);
  assert.equal(await ask(), null);
  assert.deepEqual(helper.load().restarts, []);
  await assert.rejects(answer(id, "restarting"), /don't know/);
});

test("the record keeps 1000 and show lists the last 20", async () => {
  store.write("banada-helper", { helper: HELPER, record: Array.from({ length: 1000 }, () => ({ at: now, who: HELPER, what: "restart", result: "asked" })) });
  await restart();
  assert.equal(record().length, 1000);
  assert.equal(helper.describe().split("\n").filter((l) => l.startsWith("<t:")).length, 20);
});

test("the helper's tries are limited, and the owner hears of it once", async () => {
  const may = (id) => helper.mayTry(world.client, user(id));
  for (let i = 0; i < 12; i++) assert.equal(await may(HELPER), true);
  for (let i = 0; i < 5; i++) assert.equal(await may(HELPER), false);
  assert.equal(toOwner().filter((t) => /has tried 12 things/.test(t)).length, 1);
  assert.equal(await may(OWNER), true);
  now += 3600_001;
  assert.equal(await may(HELPER), true);
});

test("messages about people waiting are limited; the rest are told later", async () => {
  const many = (n) => `3000000000000000${String(n).padStart(2, "0")}`;
  const ids = Array.from({ length: 14 }, (_, i) => many(i));
  for (let i = 1; i <= 14; i++) await tell(waiting(ids.slice(0, i)));
  assert.equal(toOwner().length, 10);
  now += 3600_001;
  await tell(waiting(ids));
  assert.match(toOwner().at(-1), /4 people are waiting/);
});
