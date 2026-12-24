/**
 * The /help card: the commands of one group at a time, picked from a menu.
 * The menu keeps working after a restart (core/components.js, prefix "help"):
 * the custom id holds who asked, so anyone else who uses it gets their own copy.
 */
const { ActionRowBuilder, MessageFlags, StringSelectMenuBuilder } = require("discord.js");
const cards = require("../../core/cards");
const icons = require("../../utils/icons");

const PREFIX = "help";
const PER_PAGE = 15;

// In menu order. `features`: the folders in src/features a group covers;
// "server" also takes anything not listed here.
const GROUPS = [
  { key: "music", label: "Music", features: ["music"] },
  { key: "levels", label: "Levels", features: ["levels"] },
  { key: "minecraft", label: "Minecraft and Banada", features: ["banada-app"] },
  { key: "server", label: "Server", features: [] },
  { key: "voice", label: "Voice", features: ["voicemaster"] },
  { key: "fun", label: "Fun", features: ["giveaways", "suggest", "boards"] },
  // Commands Discord hides from ordinary members, whatever folder they are in.
  { key: "staff", label: "Staff", features: [] },
];

// The music commands, most used first, each with its icon.
const MUSIC = {
  play: "play_mint",
  playtop: "play_mint",
  playskip: "play_mint",
  skip: "skip_cyan",
  previous: "previous_cyan",
  stop: "stop_coral",
  queue: "queue_violet",
  shuffle: "shuffle_violet",
  volume: "vol_up_amber",
  pause: "pause_amber",
  resume: "play_cyan",
  nowplaying: "queue_cyan",
  skipto: "skip_cyan",
  replay: "previous_cyan",
  rewind: "previous_cyan",
  foward: "skip_cyan",
  seek: "skip_cyan",
  loop: "loop_one_violet",
  loopqueue: "loop_violet",
  autoplay: "autoplay_violet",
  move: "queue_violet",
  remove: "queue_violet",
  clearqueue: "queue_violet",
  banada: "play_mint",
  join: "play_mint",
  leave: "stop_coral",
};

function featureByCommand() {
  const map = new Map();
  for (const feature of require("../../handlers/features").loadFeatures())
    for (const command of feature.commands) map.set(command.data.name, feature.name);
  return map;
}

/** Every command, sorted into pages: [{ key, label, value, commands: [json] }] */
function pages(client) {
  const features = featureByCommand();
  const byGroup = new Map(GROUPS.map((g) => [g.key, []]));
  for (const command of client.commands.values()) {
    const json = command.data.toJSON();
    const staff = json.default_member_permissions != null;
    const group = staff
      ? "staff"
      : GROUPS.find((g) => g.features.includes(features.get(json.name)))?.key ?? "server";
    byGroup.get(group).push(json);
  }

  const order = Object.keys(MUSIC);
  const rank = (name) => (order.includes(name) ? order.indexOf(name) : order.length);
  byGroup.get("music").sort((a, b) => rank(a.name) - rank(b.name));

  const out = [];
  for (const { key, label } of GROUPS) {
    const commands = byGroup.get(key);
    const count = Math.ceil(commands.length / PER_PAGE);
    for (let i = 0; i < count; i++)
      out.push({
        key,
        label: count > 1 ? `${label} (${i + 1}/${count})` : label,
        value: `${key}:${i + 1}`,
        commands: commands.slice(i * PER_PAGE, (i + 1) * PER_PAGE),
      });
  }
  return out;
}

const ids = new WeakMap(); // client -> Map(guild id -> Map(command name -> id))

/** The registered commands' ids, for clickable mentions. Empty when Discord won't say. */
async function commandIds(client, guild) {
  const known = ids.get(client) ?? new Map();
  ids.set(client, known);
  const key = guild?.id ?? "";
  if (known.has(key)) return known.get(key);

  const found = new Map();
  let complete = true;
  // Global commands first; a server's own (npm run deploy -- --guild) win.
  for (const manager of [client.application?.commands, guild?.commands]) {
    if (!manager) continue;
    try {
      for (const command of (await manager.fetch()).values()) found.set(command.name, command.id);
    } catch {
      complete = false;
    }
  }
  if (complete) known.set(key, found);
  return found;
}

/** A command with subcommands can't be mentioned by itself. */
const hasSubcommands = (json) => (json.options ?? []).some((o) => o.type === 1 || o.type === 2);

/**
 * @param {object} client
 * @param {string} ownerId who may flip this card in place
 * @param {{ value?: string, ids?: Map<string, string> }} [options]
 */
function helpMessage(client, ownerId, { value, ids: known = new Map() } = {}) {
  const all = pages(client);
  const page = all.find((p) => p.value === value) ?? all[0];

  const lines = (page?.commands ?? []).map((json) => {
    const id = known.get(json.name);
    const name = id && !hasSubcommands(json) ? `</${json.name}:${id}>` : `**/${json.name}**`;
    const icon = page.key === "music" && MUSIC[json.name] ? `${icons.text(MUSIC[json.name])}  ` : "";
    return `${icon}${name}  ${json.description}`;
  });

  const menu = new StringSelectMenuBuilder()
    .setCustomId(`${PREFIX}:${ownerId}`)
    .addOptions(
      all.map((p) => ({
        label: p.label,
        value: p.value,
        emoji: icons.get(`group_${p.key}`),
        default: p === page,
      }))
    );

  return cards.payload(
    cards.card({
      colour: cards.COLOURS.cyan,
      parts: ["## Commands", lines.join("\n"), new ActionRowBuilder().addComponents(menu)],
    })
  );
}

/** A pick from the menu. */
async function onSelect(interaction, client, [ownerId]) {
  const known = await commandIds(client, interaction.guild);
  const value = interaction.values?.[0];
  if (interaction.user.id === ownerId)
    return interaction.update(helpMessage(client, ownerId, { value, ids: known }));
  return interaction.reply({
    ...helpMessage(client, interaction.user.id, { value, ids: known }),
    flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
  });
}

module.exports = { PREFIX, GROUPS, pages, commandIds, helpMessage, onSelect };
