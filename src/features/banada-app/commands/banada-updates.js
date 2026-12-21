const { ChannelType, PermissionFlagsBits, SlashCommandBuilder } = require("discord.js");
const service = require("../service");

/**
 * @description Where Banada posts "pack updated" messages (bot owner only).
 * The setting is one for the whole bot, and its server is the one whose members
 * count for Banada sign-in, so an admin of some other server must not set it.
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

  async execute(interaction, client) {
    if (!client.owner || interaction.user.id !== String(client.owner))
      return interaction.editReply("Only the bot's owner can choose where Banada posts.");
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
