/**
 * Banada app link: /server, /banada-updates, and the /api/banada/* routes
 * Banada Admin calls (see service.js and docs/BANADA-APP.md).
 */
const { loadCommandFiles } = require("../../handlers/features");
const { listeners } = require("../../core");
const buddies = require("./buddies");

module.exports = {
  name: "banada-app",
  commands: loadCommandFiles(__dirname),
  api: require("./service"),
  setup() {
    listeners.on("messageCreate", { name: "banada-app:buddy-reply" }, (client, message) => buddies.onMessage(client, message));
  },
};
