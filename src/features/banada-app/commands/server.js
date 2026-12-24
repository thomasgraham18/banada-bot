const { SlashCommandBuilder } = require("discord.js");
const service = require("../service");
const cards = require("../../../core/cards");

/**
 * @description Is the Minecraft server up, and who's on? (Banada Admin tells the bot.)
 */
module.exports = {
  data: new SlashCommandBuilder()
    .setName("server")
    .setDescription("Is the Minecraft server up, and who's playing?"),

  async execute(interaction) {
    const card = service.serverCard(service.describeStatus(service.currentStatus()));
    await interaction.editReply(cards.payload(card));
  },
};
