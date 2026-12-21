const { ChannelType, PermissionFlagsBits, SlashCommandBuilder } = require("discord.js");
const service = require("../service");

/**
 * @description Where Banada posts "pack updated" messages (Manage Server only).
 */
module.exports = {
  ephemeral: true,
  data: new SlashCommandBuilder()
    .setName("banada-updates")
    .setDescription("Choose where Banada posts pack updates")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption((o) =>
      o.setName("channel")
        .setDescription("Channel for update posts (leave empty to turn them off)")
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    .addRoleOption((o) => o.setName("ping").setDescription("Role to ping with each update (optional)")),

  async execute(interaction) {
    const channel = interaction.options.getChannel("channel");
    const role = interaction.options.getRole("ping");
    service.setChannel(channel?.id ?? null, channel ? role?.id ?? null : null);
    await interaction.editReply(
      channel
        ? `Banada will post pack updates in ${channel}${role ? ` and ping ${role}` : ""}.`
        : "Banada update posts are off."
    );
  },
};
