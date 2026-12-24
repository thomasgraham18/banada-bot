const { SlashCommandBuilder } = require("discord.js");
const { reply } = require("../reply");

/**
 * @description Play the previous song
 */
module.exports = {
  // Slash command properties
  data: new SlashCommandBuilder()
    .setName("previous")
    .setDescription("Play the previous song"),

  // Command execution
  async execute(interaction, client) {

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

    if (queue.previousSongs.length == 0) {
      reply(interaction, "stop", "dot_coral", "**There are no previous songs**");
    } else {
      await queue.previous();

      reply(interaction, "move", "previous_cyan", "Went back a song");
    }
  },
};
