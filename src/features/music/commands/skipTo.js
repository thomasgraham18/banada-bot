const { SlashCommandBuilder } = require("discord.js");
const { reply } = require("../reply");

/**
 * @description Skips to a certain song in the queue.
 */
module.exports = {
  // Slash command properties
  data: new SlashCommandBuilder()
    .setName("skipto")
    .setDescription("Skips to a certain song in the queue.")
    .addIntegerOption((option) =>
      option
        .setName("position")
        .setMinValue(1)
        .setDescription("The position of the song in the queue.")
        .setRequired(true)
    ),
  // Command execution
  async execute(interaction, client) {

    const args = interaction.options.getInteger("position");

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

    if (args < 1 || args >= queue.songs.length)
      return interaction.editReply("Song not found.");

    await queue.jump(args);

    reply(interaction, "move", "skip_cyan", `**Skip to:** ${args}`);
  },
};
