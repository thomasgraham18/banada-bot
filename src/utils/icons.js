/**
 * The bot's own emojis: button icons, and the little pictures and progress bar
 * pieces used in cards.
 *
 * The PNGs in assets/icons (white, "np_...") and everything in assets/emoji
 * ("bb_...", .png or .gif) are uploaded once as *application emojis*: custom
 * emojis that belong to the bot itself, so they work in every server without
 * using any server's emoji slots. sync() runs at startup, uploads whatever is
 * missing and remembers the ids.
 *
 * Until sync() has succeeded (or if an upload fails), get() and text() give a
 * plain Unicode emoji instead, so buttons and cards always work.
 *
 * To change an icon: replace its PNG, delete the old emoji under
 * "Emojis" in the Discord Developer Portal, and restart the bot.
 */
const fs = require("fs");
const path = require("path");
const { green, yellow, magenta } = require("chalk");

const ICON_DIR = path.join(__dirname, "..", "assets", "icons");
const EMOJI_DIR = path.join(__dirname, "..", "assets", "emoji");
// Emoji names on Discord: np_play, np_pause, ... and bb_play_mint, bb_playing, ...
const NAME_PREFIX = "np_";
const CARD_PREFIX = "bb_";

/** icon name (= file name in assets/icons) -> fallback Unicode emoji */
const FALLBACKS = {
  play: "▶️",
  pause: "⏸️",
  stop: "⏹️",
  skip: "⏭️",
  previous: "⏮️",
  queue: "📋",
  shuffle: "🔀",
  loop: "🔁",
  loop_one: "🔂",
  autoplay: "♾️",
  vol_down: "🔉",
  vol_up: "🔊",
};

/** Stand-ins for the card emojis that aren't a tinted button icon. */
const CARD_FALLBACKS = {
  playing: "▶️",
  medal_1: "🥇",
  medal_2: "🥈",
  medal_3: "🥉",
  crown: "👑",
  dot_mint: "🟢",
  dot_coral: "🔴",
  dot_amber: "🟡",
  group_music: "🎵",
  group_levels: "📈",
  group_minecraft: "⛏️",
  group_server: "🛠️",
  group_voice: "🔊",
  group_fun: "🎉",
  group_staff: "🛡️",
};

const BAR_PIECES = ["start", "fill", "knob_start", "knob", "knob_end"];

/** "play_mint" -> "play" */
const untinted = (name) => name.replace(/_(cyan|mint|coral|violet|amber)$/, "");

/** emoji name without "np_" / "bb_" -> { id, name, animated } of the uploaded application emoji */
const uploaded = new Map();

/**
 * What to pass to ButtonBuilder#setEmoji for an icon. A tinted name
 * ("skip_cyan") falls back to the white icon, then to Unicode.
 * @param {string} name
 * @returns {{ id: string, name: string, animated?: boolean } | string | undefined}
 */
function get(name) {
  const base = untinted(name);
  return uploaded.get(name) ?? uploaded.get(base) ?? CARD_FALLBACKS[name] ?? FALLBACKS[base];
}

const mention = (e) => `<${e.animated ? "a" : ""}:${e.name}:${e.id}>`;

/** The emoji to write inside text. */
function text(name) {
  const emoji = uploaded.get(name);
  if (emoji) return mention(emoji);
  return CARD_FALLBACKS[name] ?? FALLBACKS[untinted(name)] ?? "";
}

/**
 * A progress bar made of emojis, or null when a piece is missing (the caller
 * then draws its own text bar). Keep it in the same text block as some words,
 * or Discord shows the emojis large.
 * @param {number} ratio 0 to 1
 * @param {"cyan"|"amber"|"violet"} colour
 */
function bar(ratio, colour, segments = 12) {
  const names = [...BAR_PIECES.map((p) => `bar_${colour}_${p}`), "bar_empty", "bar_empty_end"];
  if (!names.every((n) => uploaded.has(n))) return null;
  const piece = (p) => mention(uploaded.get(p.startsWith("empty") ? `bar_${p}` : `bar_${colour}_${p}`));

  const clamped = Math.min(1, Math.max(0, Number(ratio) || 0));
  const last = segments - 1;
  const knob = Math.round(clamped * last);
  let out = "";
  for (let i = 0; i < segments; i++) {
    if (i === knob) out += piece(i === 0 ? "knob_start" : i === last ? "knob_end" : "knob");
    else if (i < knob) out += piece(i === 0 ? "start" : "fill");
    else out += piece(i === last ? "empty_end" : "empty");
  }
  return out;
}

/** [name we use, emoji name on Discord, file] for everything that should exist. */
function wanted(emojiDir) {
  const list = Object.keys(FALLBACKS).map((n) => [n, NAME_PREFIX + n, path.join(ICON_DIR, `${n}.png`)]);
  if (fs.existsSync(emojiDir)) {
    for (const file of fs.readdirSync(emojiDir).sort()) {
      const { name, ext } = path.parse(file);
      if (ext === ".png" || ext === ".gif") list.push([name, CARD_PREFIX + name, path.join(emojiDir, file)]);
    }
  }
  return list;
}

/**
 * Makes sure every icon exists as an application emoji. Call once after login.
 * Never throws: whatever fails keeps its Unicode fallback.
 * @param {BotClient} client
 * @param {string} [emojiDir] another folder for the card emojis (tests)
 */
async function sync(client, emojiDir = EMOJI_DIR) {
  try {
    const existing = await client.application.emojis.fetch();
    let created = 0;
    let failed = 0;

    for (const [name, emojiName, file] of wanted(emojiDir)) {
      try {
        let emoji = existing.find((e) => e.name === emojiName);
        if (!emoji) {
          if (!fs.existsSync(file)) continue;
          emoji = await client.application.emojis.create({ attachment: file, name: emojiName });
          created++;
        }
        uploaded.set(name, { id: emoji.id, name: emoji.name, animated: Boolean(emoji.animated) });
      } catch (err) {
        failed++;
        console.warn(yellow("[WARN]"), `Could not upload the emoji ${emojiName}:`, err?.message ?? err);
      }
    }

    console.log(
      `${green("[SUCCESS]")} Icons ready (${magenta(
        uploaded.size
      )} application emojis${created ? `, ${created} uploaded just now` : ""}${failed ? `, ${failed} failed` : ""}).`
    );
  } catch (err) {
    console.warn(
      yellow("[WARN]"),
      "Could not set up the icons, using standard emojis instead:",
      err?.message ?? err
    );
  }
}

module.exports = { get, text, bar, sync, FALLBACKS, CARD_FALLBACKS };
