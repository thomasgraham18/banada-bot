/**
 * The one-line cards the music commands and events answer with: an icon, the
 * words, and an accent colour for the kind of thing that happened.
 */
const cards = require("../../core/cards");
const icons = require("../../utils/icons");

const KINDS = {
  add: "mint", // something joined the queue (or the bot joined)
  move: "cyan", // moving through songs
  order: "violet", // order, loop, autoplay
  level: "amber", // volume, pause, time
  stop: "coral", // stopping, and errors
};

/**
 * @param {keyof typeof KINDS} kind
 * @param {string} icon a name from utils/icons.js
 * @param {string} line the words
 * @param {{ thumbnail?: string, below?: string }} [extra]
 */
function message(kind, icon, line, { thumbnail, below } = {}) {
  const words = `${icons.text(icon)}  ${line}${below ? `\n${below}` : ""}`;
  return cards.payload(
    cards.card({ colour: cards.COLOURS[KINDS[kind]], parts: [{ text: words, thumbnail }] })
  );
}

/** Answers a (deferred) command with such a card. */
const reply = (interaction, kind, icon, line, extra) =>
  interaction.editReply(message(kind, icon, line, extra));

/** The volume line with its bar (200% is full). */
function volume(interaction, line, value) {
  return reply(interaction, "level", "vol_up_amber", line, {
    below: icons.bar(value / 200, "amber", 8) ?? undefined,
  });
}

module.exports = { message, reply, volume, KINDS };
