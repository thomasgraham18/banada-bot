/**
 * Daily copy of the database and the panel's settings files.
 *
 * Goes to BACKUP_DIR, one dated set per day, keeping the last 14. Under Docker,
 * point BACKUP_DIR at a folder on the PC: the data volume itself is exactly what
 * a backup has to survive losing. See BACKUPS.md.
 */
const fs = require("fs");
const path = require("path");
const db = require("./db");
const { DATA_DIR } = require("../utils/store");

const KEEP_DAYS = 14;
const CHECK_MS = 6 * 3600e3;
// Not panel.json: it only holds the panel password, which is made again if lost.
const JSON_FILES = ["settings.json", "reaction-roles.json", "banada-app.json"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const backupDir = () => process.env.BACKUP_DIR || path.join(DATA_DIR, "backups");

/** Writes today's backup if there isn't one yet. Returns its folder, or null. */
function backup({ dir = backupDir(), now = new Date() } = {}) {
  const day = now.toLocaleDateString("en-CA"); // YYYY-MM-DD, local time
  const target = path.join(dir, day);
  if (fs.existsSync(target)) return null;

  // VACUUM INTO gives a consistent copy while the bot runs. It is written next
  // to the live database first: SQLite is unreliable on folders shared into Docker.
  const snapshot = path.join(DATA_DIR, "backup.tmp.db");
  const partial = `${target}.partial`;
  fs.rmSync(snapshot, { force: true });
  fs.rmSync(partial, { recursive: true, force: true });
  fs.mkdirSync(partial, { recursive: true });
  // Keeps backups out of git when the folder sits inside the repo.
  fs.writeFileSync(path.join(dir, ".gitignore"), "*\n");
  try {
    db.run("VACUUM INTO ?", snapshot);
    fs.copyFileSync(snapshot, path.join(partial, "bot.db"));
    for (const name of JSON_FILES) {
      const file = path.join(DATA_DIR, name);
      if (fs.existsSync(file)) fs.copyFileSync(file, path.join(partial, name));
    }
    fs.renameSync(partial, target);
  } finally {
    fs.rmSync(snapshot, { force: true });
    fs.rmSync(partial, { recursive: true, force: true });
  }

  const old = fs.readdirSync(dir).filter((name) => DAY.test(name)).sort().slice(0, -KEEP_DAYS);
  for (const name of old) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
  return target;
}

function run() {
  try {
    const written = backup();
    if (written) console.log(`[backup] saved ${written}`);
  } catch (err) {
    console.error(`[backup] failed: ${err.message}`);
  }
}

let timer = null;
function start() {
  if (timer) return;
  run();
  timer = setInterval(run, CHECK_MS);
  timer.unref?.();
}

module.exports = { backup, start, KEEP_DAYS };
