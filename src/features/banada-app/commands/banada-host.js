const { SlashCommandBuilder } = require("discord.js");
const ui = require("../../../core/ui");
const helper = require("../helper");

/** @description Let waiting people in and restart the Minecraft server (the helper and the bot owner). */
module.exports = {
  ephemeral: true,
  data: new SlashCommandBuilder()
    .setName("banada-host")
    .setDescription("Let people in and restart the server (helper only)")
    .addSubcommand((s) => s.setName("waiting").setDescription("Who is waiting to get in"))
    .addSubcommand((s) => s.setName("restart").setDescription("Restart the Minecraft server")),

  async execute(interaction, client) {
    if (!helper.allowed(client, interaction.user.id))
      return interaction.editReply("Only the helper and the bot's owner can use this.");
    if (interaction.options.getSubcommand() === "waiting")
      return interaction.editReply(await helper.waitingMessage(client, interaction.user.id));
    const yes = await ui.confirm(interaction, "Restart the Minecraft server? Players get a one minute warning.", { yes: "Restart" });
    if (!yes) return;
    if (!(await helper.mayTry(client, interaction.user)))
      return interaction.editReply({ content: helper.TOO_MANY, embeds: [], components: [] });
    const content = await helper.askRestart(client, interaction.user, interaction);
    await interaction.editReply({ content, embeds: [], components: [], allowedMentions: { parse: [] } });
  },
};
