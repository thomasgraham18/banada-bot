/**
 * General commands: /help, /embedjson, /embedcustom.
 * Classic command modules ({ data, execute }), deferred by interactionCreate.js.
 */
const { loadCommandFiles } = require("../../handlers/features");
const components = require("../../core/components");
const help = require("./helpCard");

module.exports = {
  name: "general",
  commands: loadCommandFiles(__dirname),
  setup() {
    components.register(help.PREFIX, help.onSelect);
  },
};
