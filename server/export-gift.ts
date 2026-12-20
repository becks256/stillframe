// The snapshot preparer runs this validation as the web account, with playback stopped.
import { readFile } from "node:fs/promises";
import { catalog, id } from "../shared/schema.js";
import "./app.js";

if (process.getuid?.() === 0)
  throw new Error("Run as the frame service account.");
const raw = JSON.parse(
  await readFile("/var/lib/stillframe/catalog.json", "utf8"),
);
const { revision: _revision, ...gift } = catalog
  .extend({ revision: id.optional() })
  .parse(raw);
const ids = new Set(gift.media.map((item) => item.id));
const lists = new Set(gift.playlists.map((list) => list.id));
if (
  ids.size !== gift.media.length ||
  lists.size !== gift.playlists.length ||
  gift.playlists.some((list) => list.items.some((item) => !ids.has(item))) ||
  (gift.settings.defaultPlaylist &&
    !lists.has(gift.settings.defaultPlaylist)) ||
  (gift.playback.playlistId && !lists.has(gift.playback.playlistId)) ||
  (gift.playback.mediaId && !ids.has(gift.playback.mediaId)) ||
  gift.playback.order.some((item) => !ids.has(item))
) {
  throw new Error("Invalid gift media or playlist reference.");
}
process.stdout.write(JSON.stringify(gift));
