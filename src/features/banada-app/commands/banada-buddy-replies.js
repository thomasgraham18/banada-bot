const { PermissionFlagsBits, SlashCommandBuilder } = require("discord.js");
const buddies = require("../buddies");

const SAYS = {
  off: "Buddy replies are off.",
  me: "Mention me and your own buddy answers. Only for you.",
  friends: "Friends with one of the friends' series buddies are now answered by it.",
};

/** @description Who Banada Bot answers as their buddy (bot owner only). */
module.exports = {
  ephemeral: true,
  data: new SlashCommandBuilder()
    .setName("banada-buddy-replies")
    .setDescription("Answer friends as their buddy when they mention me")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption((o) =>
      o.setName("who")
        .setDescription("Who gets their buddy")
        .setRequired(true)
        .addChoices({ name: "Nobody (off)", value: "off" }, { name: "Only me (testing)", value: "me" }, { name: "Friends", value: "friends" })),

  async execute(interaction, client) {
    if (!client.owner || interaction.user.id !== String(client.owner))
      return interaction.editReply("Only the bot's owner can change this.");
    const who = interaction.options.getString("who");
    buddies.setMode(who);
    const known = buddies.load().faces[interaction.user.id];
    const note = who === "me" && !known ? " I don't know your buddy yet: open Banada while signed in." : "";
    await interaction.editReply(SAYS[who] + note);
  },
};
