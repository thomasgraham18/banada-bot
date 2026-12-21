/** Jail keeps roles, harsh filters need permission, private channels stay private. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "banada-safety-test-"));
const { Collection, PermissionFlagsBits: P, ChannelType } = require("discord.js");
const { punish, config, db } = require("../core");
const { canRepost } = require("../core/visibility");

/** A member whose role changes, like discord.js, only show on the returned copy. */
function fakeGuild(memberRoles) {
  const role = (id) => ({ id, managed: false, name: id });
  const roles = new Collection(["g", "jail", "a", "b"].map((id) => [id, role(id)]));
  const guild = {
    id: "g",
    client: { user: { id: "bot", username: "bot" } },
    roles: { cache: roles },
    channels: { cache: new Collection(), fetch: async () => null },
    members: { me: { permissions: { has: () => true }, roles: { highest: { comparePositionTo: () => 1 } } } },
  };
  const state = new Set(memberRoles);
  const member = () => ({
    id: "u",
    guild,
    user: { id: "u", tag: "u", send: async () => {} },
    roles: {
      cache: new Collection([...state].map((id) => [id, role(id)])),
      add: async (r) => ([r].flat().forEach((x) => state.add(x.id ?? x)), member()),
      remove: async (r) => ([r].flat().forEach((x) => state.delete(x.id ?? x)), member()),
    },
  });
  return { guild, state, member };
}

test("jailing twice then unjailing gives the roles back", async () => {
  config.set("g", config.KEYS.JAIL_STRIP_ROLES, true);
  const { state, member } = fakeGuild(["a", "b"]);

  // No jail role yet: nothing may be stripped.
  assert.equal((await punish(member(), "jail")).ok, false);
  assert.deepEqual([...state].sort(), ["a", "b"]);

  config.set("g", config.KEYS.JAIL_ROLE, "jail");
  assert.equal((await punish(member(), "jail")).ok, true);
  assert.equal((await punish(member(), "jail")).ok, true);
  assert.deepEqual([...state], ["jail"]);
  assert.equal((await punish(member(), "unjail")).ok, true);
  assert.deepEqual([...state].sort(), ["a", "b"]);
  assert.equal(db.get("SELECT 1 FROM jail_saved_roles"), undefined);
});

test("a private channel is only copied somewhere just as private", () => {
  const everyone = { id: "everyone" };
  const staff = { id: "staff" };
  const channel = (id, viewers) => ({
    id,
    type: ChannelType.GuildText,
    permissionsFor: (who) => ({ has: (flag) => flag !== P.Connect && viewers.includes(who.id ?? who) }),
  });
  const guild = { roles: { everyone, cache: new Collection([["everyone", everyone], ["staff", staff]]) }, members: {} };
  const on = (c) => Object.assign(c, { guild });
  const open = on(channel("open", ["everyone", "staff"]));
  const staffOnly = on(channel("staff", ["staff"]));
  const staffBoard = on(channel("board", ["staff"]));
  assert.equal(canRepost(staffOnly, open), false);
  assert.equal(canRepost(staffOnly, staffBoard), true);
  assert.equal(canRepost(open, staffBoard), true);
  // Denied to one role that can still read the board; locked voice chat.
  assert.equal(canRepost(on(channel("no-staff", ["everyone"])), open), false);
  assert.equal(canRepost({ ...open, id: "vc", type: ChannelType.GuildVoice }, staffBoard), false);
  assert.equal(canRepost({ ...staffOnly, type: ChannelType.PrivateThread }, staffBoard), false);
});

test("only the bot owner chooses the Banada updates channel", async () => {
  const command = require("../features/banada-app/commands/banada-updates");
  const service = require("../features/banada-app/service");
  const replies = [];
  const interaction = (id) => ({
    user: { id },
    options: { getChannel: () => ({ id: "123456789012345678" }), getRole: () => null },
    editReply: async (m) => replies.push(m),
  });
  await command.execute(interaction("2"), { owner: "1" });
  await command.execute(interaction("2"), { owner: undefined });
  assert.equal(service.settings().channelId, null);
  await command.execute(interaction("1"), { owner: "1" });
  assert.equal(service.settings().channelId, "123456789012345678");
});
