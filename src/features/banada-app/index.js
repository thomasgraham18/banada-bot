/**
 * Banada app link: /server, /banada-updates, the helper (/banada-helper and
 * /banada-host, helper.js), and the /api/banada/* routes Banada Admin calls
 * (see service.js and BANADA-APP.md).
 */
const { loadCommandFiles } = require("../../handlers/features");
const { listeners, components } = require("../../core");
const buddies = require("./buddies");
const helper = require("./helper");

module.exports = {
  name: "banada-app",
  commands: loadCommandFiles(__dirname),
  api: require("./service"),
  setup(client) {
    components.register(helper.PREFIX, helper.onButton, { dm: true });
    client?.once?.("clientReady", () => helper.resume(client));
    listeners.on("messageCreate", { name: "banada-app:buddy-reply" }, (client, message) => buddies.onMessage(client, message));
  },
};
