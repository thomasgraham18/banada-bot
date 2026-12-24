const {
  SlashCommandBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require("discord.js");
const cards = require("../../../core/cards");

// Titles go inside [link](url) markdown and must not fill the message.
const title = (name) => {
  const s = String(name ?? "Unknown").replace(/[[\]]/g, "");
  return s.length > 60 ? `${s.slice(0, 59)}…` : s;
};
const entry = (song, mark = "") => {
  const link = song.url ? `[${title(song.name)}](${song.url})` : title(song.name);
  return `${mark}${link}${mark} \`[${song.formattedDuration}]\` • ${song.user ?? ""}`;
};

/**
 * One page of the queue as a card.
 * @param {{ guild: string, thumbnail?: string, current: string, rest: string, footer: string }} page
 * @param {ActionRowBuilder} [row] the page buttons
 */
const buildPage = ({ guild, thumbnail, current, rest, footer }, row) =>
  cards.payload(
    cards.card({
      colour: cards.COLOURS.cyan,
      parts: [
        { text: `-# Queue - ${guild}\n**Currently Playing:**\n${current}`, thumbnail },
        cards.SEPARATOR,
        // Leaves room for the other blocks within Discord's text limit.
        cards.cut(`**Rest of queue:**${rest ? `\n${rest}` : "  nothing"}`, 3400),
        `-# ${footer}`,
        row,
      ],
    })
  );

const QueuePage = async (message, pages, timeout) => {
  if (!message?.channel) throw new Error("Channel is inaccessible.");

  if (!pages) throw new Error("Pages are not given.");

  const row1 = new ButtonBuilder()
    .setCustomId("back")
    .setLabel("⬅")
    .setStyle(ButtonStyle.Secondary);
  const row2 = new ButtonBuilder()
    .setCustomId("next")
    .setLabel("➡")
    .setStyle(ButtonStyle.Secondary);
  const row = new ActionRowBuilder().addComponents(row1, row2);

  let page = 0;

  const curPage = await message.editReply(buildPage(pages[page], row));

  if (pages.length == 0) return;

  const filter = (m) => m.user.id === message.user.id;

  const collector = await curPage.createMessageComponentCollector({
    filter,
    time: timeout,
  });

  collector.on("collect", async (interaction) => {
    if (!interaction.deferred) await interaction.deferUpdate();
    if (interaction.customId === "back") {
      page = page > 0 ? --page : pages.length - 1;
    } else if (interaction.customId === "next") {
      page = page + 1 < pages.length ? ++page : 0;
    }
    curPage.edit(buildPage(pages[page], row));
  });

  collector.on("end", () => {
    const disabled = new ActionRowBuilder().addComponents(
      row1.setDisabled(true),
      row2.setDisabled(true)
    );
    // The message may have been deleted by the time the collector ends.
    curPage.edit(buildPage(pages[page], disabled)).catch(() => {});
  });

  return curPage;
};

/**
 * @description Show the queue
 */
module.exports = {
  // Slash command properties
  data: new SlashCommandBuilder()
    .setName("queue")
    .setDescription("Show the queue")
    .addIntegerOption((option) =>
      option.setName("page").setMinValue(1).setDescription("Page number to show.")
    ),
  // Command execution
  async execute(interaction, client) {

    const args = interaction.options.getInteger("page");

    const queue = client.distube.getQueue(interaction);

    // Check if queue is empty
    if (!queue)
      return interaction.editReply(`There is nothing in the queue right now!`);

    const { channel } = interaction.member.voice;

    // Check if user is in a voice channel
    if (!channel)
      return interaction.editReply("You are not in a voice channel!");

    // Make sure the bot is in the same channel as the user
    if (
      interaction.member.voice.channel !==
      interaction.guild.members.me.voice.channel
    )
      return interaction.editReply(
        "You are not in the same voice channel as me!"
      );

    // songs[0] is the current song, so only length - 1 songs are listed.
    const pagesNum = Math.max(1, Math.ceil((queue.songs.length - 1) / 10));

    const songStrings = [];
    for (let i = 1; i < queue.songs.length; i++)
      songStrings.push(`**${i}.** ${entry(queue.songs[i])}`);

    const pages = [];
    for (let i = 0; i < pagesNum; i++) {
      pages.push({
        guild: interaction.guild.name,
        thumbnail: queue.songs[0].thumbnail,
        current: entry(queue.songs[0], "**"),
        rest: songStrings.slice(i * 10, i * 10 + 10).join("\n"),
        footer: `page • ${i + 1}/${pagesNum} | ${queue.songs.length} songs | ${queue.formattedDuration} • total duration`,
      });
    }

    if (!args) {
      if (pagesNum > 1) return QueuePage(interaction, pages, 60000);
      else return interaction.editReply(buildPage(pages[0]));
    } else {
      if (args < 1) return interaction.editReply("Page must be 1 or higher.");
      if (args > pagesNum)
        return interaction.editReply(
          `There are only ${pagesNum} pages available.`
        );
      return interaction.editReply(buildPage(pages[args - 1]));
    }
  },
};
