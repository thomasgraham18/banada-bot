/**
 * WP8 /autorole: join roles, reaction roles, button roles, dropdown roles.
 * See docs/bleed-server-mgmt-guide/packages/WP08-autorole.md.
 */
const store = require("./db"); // runs migrations

module.exports = {
  name: "autorole",
  commands: [require("./commands/autorole")],
  setup(client) {
    require("./listeners")(client);
  },
  api: {
    /** Role IDs a member can get alone: on joining, or from a reaction, button or dropdown. */
    selfAssignRoles: (guildId) => [
      ...store.join.list(guildId),
      ...store.reaction.all(guildId).map((r) => r.role_id),
      ...store.button.all(guildId).map((r) => r.role_id),
      ...store.dropdown.all(guildId).flatMap((menu) => menu.options.map((o) => o.role_id)),
    ],
    /** Join roles of a guild (role IDs). */
    joinRoles: (guildId) => [...store.join.list(guildId)],
    /**
     * Hands a set of reaction-role menus to this engine (the web panel's menu
     * builder uses it). Replaces everything previously synced by `managedBy`.
     * See db.js groups.syncManaged for the shape.
     */
    syncManagedMenus: (guildId, managedBy, menus) => store.groups.syncManaged(guildId, managedBy, menus),
    /** Recent reaction-role events, newest first. */
    activity: () => require("./listeners").activity,
  },
};
