/**
 * /unmute: removes whichever muted roles a member has (muted, image muted,
 * reaction muted). Filters can mute with no time limit, so this is the way back.
 */
const { SlashCommandBuilder } = require("discord.js");
const { defineCommand, punish, config, ensure, guard } = require("../../../core");

const MUTES = [["unmute", config.KEYS.MUTED_ROLE], ["unimute", config.KEYS.IMUTED_ROLE], ["unrmute", config.KEYS.RMUTED_ROLE]];

module.exports = defineCommand({
  data: new SlashCommandBuilder()
    .setName("unmute")
    .setDescription("Remove a member's muted roles")
    .addUserOption((o) => o.setName("member").setDescription("Member to unmute").setRequired(true)),
  handlers: {
    "": {
      gate: "Moderate Members",
      defer: "ephemeral",
      async run(interaction, ctx) {
        const user = ctx.options.getUser("member", true);
        ensure(user.id !== ctx.user.id || guard.isAdmin(ctx.member), "Someone else has to unmute you.");
        const member = await ctx.guild.members.fetch({ user: user.id, force: true }).catch(() => null);
        ensure(member, "That user isn't in this server.");
        const has = MUTES.filter(([, key]) => member.roles.cache.has(config.get(ctx.guild.id, key)));
        ensure(has.length, `${user} doesn't have a muted role.`);
        for (const [kind] of has) {
          const result = await punish(member, kind, { moderator: ctx.user, channel: ctx.channel });
          ensure(result.ok, `I couldn't unmute ${user}: ${result.error}.`);
        }
        return ctx.success(`${user} is no longer muted.`);
      },
    },
  },
});
