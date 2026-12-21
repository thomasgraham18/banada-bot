const { EmbedBuilder, SlashCommandBuilder } = require("discord.js");
const service = require("../service");

/**
 * @description Is the Minecraft server up, and who's on? (Banada Admin tells the bot.)
 */
module.exports = {
  data: new SlashCommandBuilder()
    .setName("server")
    .setDescription("Is the Minecraft server up, and who's playing?"),

  async execute(interaction, client) {
    const s = service.describeStatus(service.currentStatus());
    const colours = { online: 0x34d399, offline: 0xfb7185, unknown: 0xfbbf24 };
    const embed = new EmbedBuilder().setTitle(s.title).setColor(colours[s.state]);
    if (s.lines.length) embed.setDescription(s.lines.join("\n"));
    await interaction.editReply({ embeds: [embed] });
  },
};
