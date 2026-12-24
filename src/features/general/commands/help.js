const { SlashCommandBuilder } = require("discord.js");
const help = require("../helpCard");

/**
 * @description List of commands
 */
module.exports = {
  data: new SlashCommandBuilder()
    .setName("help")
    .setDescription("List of commands"),

  async execute(interaction, client) {
    const ids = await help.commandIds(client, interaction.guild);
    await interaction.editReply(help.helpMessage(client, interaction.user.id, { ids }));
  },
};
