# Banada app link

[Banada](https://github.com/thomasgraham18/banada-app) is the friends' mod and pack installer.
Banada Admin (on the same PC as the bot) tells the bot about it, so friends hear about things
in Discord even when Banada is closed.

## What it does
- **Pack updates:** every time Banada Admin publishes a pack, the bot posts
  "Minecraft 1.0.14 is out" with the pack's "what's new" note in the updates channel.
- **New Banada releases:** the app's release script posts "Banada 0.21.0 is out" (`kind: "app"`) with the
  notes friends read, once the download is checked.
- **New buddies:** when a friend's Banada buddy hatches, the bot welcomes it in the updates
  channel ("Sam just moved in, and a violet arctic fox followed them."). It pings nobody. It
  names the buddy's aura too: every buddy has one, and none is rarer than another.
- **Buddy replies (off until turned on):** mention the bot, or reply to it, and a friend's own
  buddy answers with its name and picture. `/banada-buddy-replies who:` off, me (the owner only,
  any buddy) or friends (those with a friends' series buddy). Needs **Manage Webhooks** in the
  channel; without it the buddy shows inside the bot's own reply. No pings, one answer per
  mention, one per friend every 30 s.
- **Cards:** these posts are cards with a picture from `src/assets/cards` (a picture file that
  isn't there is simply left out). Discord fetches the pictures from this repository's `main`
  branch and caches them by address, so to change one, **give the new file a new name** and change
  the name where it is used (`features/banada-app/service.js`, or `utils/player.js` for
  `playing.jpg`). The stage names that pick a buddy's picture are in
  `features/banada-app/stages.json`.
- **Play in voice:** a signed-in friend presses it on Banada's music player, and the bot
  joins the voice channel they are in, finds the song (by artist and title, like `/play`) and
  jumps to where they were. If it is already playing there, the song is queued.
- **Game Night:** the site server says when a friend calls one, and who won.
- **`/server`:** anyone can ask whether the Minecraft server is online and who's playing.
  Banada Admin sends the bot the server's state about once a minute while it runs. If it
  hasn't heard for 3 minutes, `/server` says it can't tell.
- **Helper:** the bot owner can name one friend with `/banada-helper set` (also `remove` and
  `show`, which lists the last 20 things done). The helper and the owner can use
  `/banada-host waiting` (Let in buttons) and `/banada-host restart` (restarts the Minecraft
  server, after a "are you sure"). Nothing else.
  - When someone new is waiting to get in, both get a DM with a **Let in** button. It gives
    them the waiting role picked in Banada Admin. Roles with moderator permissions are never
    given out. More than 3 new people at once make one short DM instead.
  - The helper can let in 3 people in 24 hours. Restarts are at most one in 15 minutes and 4
    in 24 hours, whoever asks.
  - The owner gets a DM about what the helper does and about every restart.
  - Restarting needs Banada Panel open, with "Restart from Discord" switched on.
- **Help alerts:** when a friend presses "Send to Thomas" or an install fails, the bot DMs
  `OWNER_ID` (at most 20 an hour).

## Set up
1. Update and restart the bot: `docker compose up -d --build`, then `npm run deploy` once
   (from `src`) so Discord learns `/server`, `/banada-updates`, `/banada-helper` and `/banada-host`.
2. In Discord: `/banada-updates channel:#updates` (optionally `ping:@Role`). Only the bot owner (OWNER_ID) can run it.
   Run it with no channel to turn the posts off.
3. Copy the **Banada link token** from the bot's startup log (`docker compose logs banadabot`),
   or set your own as `BANADA_TOKEN` in `config.json`.
4. In Banada Admin: Health → Discord, paste the bot's address (`http://127.0.0.1:3000`) and
   the token, then press **Send test**.

## API (src/web/server.js, src/features/banada-app/)
All need `Authorization: Bearer <token>`: the Banada link token or the panel token. Only
`/api/banada/*` accepts the link token, so Banada Admin never holds the panel password.

| Route | Body | Does |
|---|---|---|
| `GET /api/banada/hello` | | `{ ok, bot, channel }`: checks the link. |
| `POST /api/banada/announce` | `{ pack, version?, notes?, kind?: "mods"\|"files"\|"minecraft"\|"app", game?, test? }` | Posts to the updates channel (a `test` post pings nobody). |
| `POST /api/banada/hatch` | `{ buddy, species, friend?, color?, aura?, count?, picture? }` | Welcomes a new buddy in the updates channel. |
| `POST /api/banada/buddy` | `{ buddy, stage?: { name, how }, achievements?: [{ name, how }], friend?, species?, color?, picture? }` | Says there that a buddy grew up or achieved something. |
| `PUT /api/banada/faces` | `{ faces: [{ discordId, name, temper, species, picture, legend }] }` | Whose buddy is whose, for buddy replies. Replaces the list. |
| `POST /api/banada/night` | `{ text, edit?: message id }` | Posts Game Night's announcement or winner in the updates channel, or changes that post. Pings nobody. |
| `GET /api/banada/member/<discord id>` | | `{ member, roles? }`: is that person in the server with the updates channel, and which roles (ids, without @everyone) do they have? Banada lets in whoever has the role picked in Banada Admin. A 400 means it can't tell. |
| `GET /api/banada/members` | | `[{ id, username, name, joined }]`: the people in that server, bots left out (`name` is what the server shows, `joined` is in seconds). For Banada Admin's Friends page. |
| `GET /api/banada/roles` | | `[{ id, name, color, selfAssign }]`: that server's roles, highest first, without @everyone and managed ones. `selfAssign`: members can get it by themselves through this bot (join, reaction, button, dropdown, level, autoresponder, VoiceMaster, booster or server-tag roles). |
| `POST /api/banada/play` | `{ discordId, title, artist?, position? }` | Plays it in that member's voice channel: `{ result: "playing"\|"queued"\|"not_in_voice"\|"busy"\|"no_access", channel? }`. |
| `PUT /api/banada/waiting` | `{ role: {id, name}\|null, people: [{discordId, name, username}] }` | Who is signed in but not let in yet (the whole list, at most 50). |
| `GET /api/banada/asks` | | `{ restart: {id, at}\|null }`: a restart asked from Discord and not answered yet (120 s at most). |
| `PUT /api/banada/asks/<id>` | `{ state: "restarting"\|"up"\|"refused", why?: "off"\|"stopped"\|"busy"\|"too_often"\|"no_server" }` | How that restart went. |
| `POST /api/banada/alert` | `{ title, text?, friend? }` | DMs the owner. |
| `PUT /api/banada/status` | `{ online, players?: [names], max?, name?, address?, version? }` | Remembers the server's state for `/server` (in memory only). |

Banada Admin's Bot page uses the rest of the panel's API with the **panel** token (never the link
token), plus `GET /api/updates` and `PUT /api/updates { channelId, roleId }`: what
`/banada-updates` sets.

Errors come back as `{ error }` with a 400, in plain words the admin can show.
