/**
 * Banada app link: /server, /banada-updates, and the /api/banada/* routes
 * Banada Admin calls (see service.js and docs/BANADA-APP.md).
 */
const { loadCommandFiles } = require("../../handlers/features");

module.exports = {
  name: "banada-app",
  commands: loadCommandFiles(__dirname),
  api: require("./service"),
};
