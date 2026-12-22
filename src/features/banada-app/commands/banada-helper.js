const { EmbedBuilder, PermissionFlagsBits, SlashCommandBuilder } = require("discord.js");
const helper = require("../helper");

/** @description Name the one friend who can help run Banada (bot owner only). */
module.exports = {
  ephemeral: true,
  data: new SlashCommandBuilder()
    .setName("banada-helper")
    .setDescription("Choose a friend who can let people in and restart the server")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((s) =>
      s.setName("set")
        .setDescription("Make someone your helper")
        .addUserOption((o) => o.setName("user").setDescription("Who").setRequired(true)))
    .addSubcommand((s) => s.setName("remove").setDescription("Remove your helper"))
    .addSubcommand((s) => s.setName("show").setDescription("Who the helper is and what was done lately")),

  async execute(interaction, client) {
    if (!helper.isOwner(client, interaction.user.id))
      return interaction.editReply("Only the bot's owner can choose the helper.");
    const sub = interaction.options.getSubcommand();
    if (sub === "show")
      return interaction.editReply({ embeds: [new EmbedBuilder().setColor(0x22d3ee).setDescription(helper.describe())], allowedMentions: { parse: [] } });
    const content = sub === "set"
      ? await helper.setHelper(client, interaction.options.getUser("user"))
      : await helper.removeHelper(client);
    await interaction.editReply({ content, allowedMentions: { parse: [] } });
  },
};
