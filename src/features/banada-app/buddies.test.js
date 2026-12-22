const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "banada-buddies-test-"));
const service = require("./service");
const buddies = require("./buddies");

const OWNER = "100000000000000001";
const SAM = "100000000000000002";
const JO = "100000000000000003";
const BOT = "900000000000000009";

test("a species speaks in its own voice", () => {
  const voices = require("./voices.json");
  buddies.setFaces({ faces: [{ discordId: SAM, name: "Nib", species: "kraken" }] });
  assert.equal(buddies.load().faces[SAM].species, "kraken");
  assert.equal(buddies.line(buddies.load().faces[SAM], () => 0), voices.kraken[0]);
});

test("only those the mode names are answered, by their own buddy", async () => {
  assert.throws(() => buddies.setFaces({}), /faces is missing/);
  assert.deepEqual(
    buddies.setFaces({
      faces: [
        { discordId: OWNER, name: "Pip", temper: "brave", picture: "fox-violet-amber", legend: false },
        { discordId: SAM, name: "Nib", temper: "nope", picture: "../x", legend: true },
        { discordId: "x", name: "bad" },
      ],
    }),
    { ok: true, count: 2 }
  );
  assert.equal(buddies.faceFor(SAM, OWNER), null, "off by default");
  buddies.setMode("me");
  assert.equal(buddies.faceFor(OWNER, OWNER).name, "Pip");
  assert.equal(buddies.faceFor(SAM, OWNER), null);
  buddies.setMode("friends");
  assert.equal(buddies.faceFor(SAM, OWNER).picture, null);
  assert.equal(buddies.faceFor(OWNER, OWNER), null, "not a legend");
  assert.equal(buddies.faceFor(JO, OWNER), null);

  const posts = [];
  const hook = { owner: { id: BOT }, name: "Banada buddies", token: "t", send: async (m) => (posts.push(m), { id: "555" }) };
  const channel = { fetchWebhooks: async () => [hook], isThread: () => false };
  const client = { user: { id: BOT }, owner: OWNER, channels: { fetch: async () => ({ guildId: "g" }) } };
  const message = (over = {}) => ({
    inGuild: () => true,
    guildId: "g",
    author: { id: SAM, bot: false },
    channel,
    mentions: { users: new Map([[BOT, {}]]) },
    ...over,
  });
  service.setChannel("123456789012345678", null);
  assert.equal(await buddies.onMessage(client, message({ mentions: { users: new Map() } }), 1e6), false);
  assert.equal(await buddies.onMessage(client, message({ guildId: "other" }), 1e6), false);
  assert.equal(await buddies.onMessage(client, message(), 1e6), true);
  assert.ok(buddies.LINES.chatty.includes(posts[0].content), "no species: by temper");
  assert.deepEqual({ ...posts[0], content: "" }, { content: "", username: "Nib", avatarURL: undefined, allowedMentions: { parse: [] }, threadId: undefined });
  assert.equal(await buddies.onMessage(client, message(), 1e6 + 1000), false, "cooldown");
  // A reply to the buddy counts too.
  const reply = message({ mentions: { users: new Map() }, reference: { messageId: "555" } });
  assert.equal(await buddies.onMessage(client, reply, 2e6), true);

  // Without webhooks it answers as itself, with the buddy inside.
  let answer;
  const plain = message({ channel: {}, reply: async (m) => ((answer = m), { id: "556" }) });
  assert.equal(await buddies.onMessage(client, plain, 3e6), true);
  assert.equal(answer.embeds[0].author.name, "Nib");
  assert.equal(answer.allowedMentions.repliedUser, false);
});
