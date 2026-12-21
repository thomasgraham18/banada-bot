/**
 * /unjail: lets a jailed member out and gives back the roles jail took.
 * Filters and honeypots can jail with no time limit, so this is the way back.
 */
const { SlashCommandBuilder } = require("discord.js");
const { defineCommand, punish, ensure, guard } = require("../../../core");

module.exports = defineCommand({
  data: new SlashCommandBuilder()
    .setName("unjail")
    .setDescription("Let a jailed member out and give their roles back")
    .addUserOption((o) => o.setName("member").setDescription("Member to unjail").setRequired(true)),
  handlers: {
    "": {
      gate: "Moderate Members",
      defer: "ephemeral",
      async run(interaction, ctx) {
        const user = ctx.options.getUser("member", true);
        ensure(user.id !== ctx.user.id || guard.isAdmin(ctx.member), "Someone else has to unjail you.");
        const member = await ctx.guild.members.fetch(user.id).catch(() => null);
        ensure(member, "That user isn't in this server.");
        const result = await punish(member, "unjail", { moderator: ctx.user, channel: ctx.channel });
        ensure(result.ok, `I couldn't unjail ${user}: ${result.error}.`);
        return ctx.success(`${user} is out of jail (case #${result.case}).`);
      },
    },
  },
});
