/**
 * The bot's cards: Components V2 containers with an accent colour, an optional
 * picture and lines of text.
 *
 *   const box = cards.card({ colour: cards.COLOURS.mint, picture: "server.jpg", parts: ["### Hi"] });
 *   channel.send(cards.payload(box));
 *   message.edit(cards.asEdit(cards.payload(box)));   // also turns an old message into a card
 *
 * A V2 message can't have content or embeds, and every later edit must stay V2.
 *
 * Pictures live in assets/cards and Discord fetches them from the repository.
 * Discord caches them by address: to change one, give the new file a new name
 * (and change the name where it is used). A file that isn't there is left out.
 */
const fs = require("fs");
const path = require("path");
const {
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
} = require("discord.js");

const COLOURS = { cyan: 0x7ff0ff, mint: 0x5ef2c2, coral: 0xff8a7a, amber: 0xffb36b, violet: 0xb49cff };

const CARDS_DIR = path.join(__dirname, "..", "assets", "cards");
const CARDS_URL = "https://raw.githubusercontent.com/thomasgraham18/banada-bot/main/src/assets/cards/";

// Discord's limit for all the text of one message.
const TEXT_LIMIT = 4000;

/** Is this picture in assets/cards? */
const has = (file) => fs.existsSync(path.join(CARDS_DIR, file));

/** The picture's address, or null when the file isn't there. */
const picture = (file) => (file && module.exports.has(file) ? CARDS_URL + file : null);

const cut = (value, max = TEXT_LIMIT) => {
  const s = String(value);
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

const text = (content) => new TextDisplayBuilder().setContent(cut(content));

/** A dividing line, for `parts`. */
const SEPARATOR = Symbol("separator");

/** A "-#" sized time, for footers. */
const time = (now = Date.now()) => `<t:${Math.floor(now / 1000)}:f>`;

/**
 * @param {{ colour?: number, picture?: string, parts?: any[] }} options
 *   picture: a file name in assets/cards
 *   parts, in order: a string (text), { text, thumbnail } (text with a small
 *   picture beside it), SEPARATOR, or an action row. Empty ones are skipped.
 * @returns {ContainerBuilder}
 */
function card({ colour, picture: file, parts = [] } = {}) {
  const container = new ContainerBuilder();
  if (colour != null) container.setAccentColor(colour);

  const url = picture(file);
  if (url)
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(url))
    );

  for (const part of parts) {
    if (!part) continue;
    if (part === SEPARATOR) container.addSeparatorComponents(new SeparatorBuilder());
    else if (typeof part === "string") container.addTextDisplayComponents(text(part));
    else if (part.text !== undefined) {
      if (part.thumbnail)
        container.addSectionComponents(
          new SectionBuilder()
            .addTextDisplayComponents(text(part.text))
            .setThumbnailAccessory(new ThumbnailBuilder().setURL(part.thumbnail))
        );
      else container.addTextDisplayComponents(text(part.text));
    } else container.addActionRowComponents(part);
  }
  return container;
}

/** A message holding these components. Nobody is pinged, whatever the text says. */
const payload = (...components) => ({
  components,
  flags: MessageFlags.IsComponentsV2,
  allowedMentions: { parse: [] },
});

/** The same message as an edit: clears the text and embeds an older message may have. */
const asEdit = (message) => ({ content: null, embeds: [], ...message });

module.exports = { COLOURS, CARDS_DIR, CARDS_URL, SEPARATOR, has, picture, cut, text, time, card, payload, asEdit };
