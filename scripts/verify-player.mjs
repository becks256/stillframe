import { readFile } from "node:fs/promises";
import { createConnection } from "node:net";
import { createInterface } from "node:readline";
import { setTimeout as wait } from "node:timers/promises";

const root = "/var/lib/stillframe";
const readCatalog = async () =>
  JSON.parse(await readFile(root + "/catalog.json", "utf8"));
const expected = async () => {
  const { playback, media, revision } = await readCatalog();
  const cursor = await readFile(root + "/position.json", "utf8")
    .then(JSON.parse)
    .catch(() => null);
  if (cursor && cursor.revision === revision) playback.mediaId = cursor.mediaId;
  const item = media.find((m) => m.id === playback.mediaId);
  if (!item) throw new Error("Select a test photo in Stillframe first.");
  return root + "/media/" + item.id + "." + item.ext;
};
await expected();
if (process.argv.includes("--selection")) process.exit(0);

async function check() {
  const socket = createConnection("/run/stillframe-mpv/player.sock");
  const lines = createInterface({ input: socket });
  const timeout = setTimeout(() => socket.destroy(), 2500);
  try {
    const properties = [
      "path",
      "vo-configured",
      "current-vo",
      "video-params",
      "video-out-params",
    ];
    for (const key of properties) {
      socket.write(
        JSON.stringify({
          command: ["get_property", key],
          request_id: properties.indexOf(key),
        }) + "\n",
      );
    }
    const replies = [];
    for await (const line of lines) {
      const message = JSON.parse(line);
      if (message.request_id == null) continue;
      if (message.error !== "success") return false;
      replies[message.request_id] = message.data;
      if (
        replies.filter((value) => value !== undefined).length ===
        properties.length
      ) {
        const [path, configured, output, source, frame] = replies;
        if (
          path !== (await expected()) ||
          !configured ||
          output !== "gpu" ||
          !source?.w ||
          !frame?.w
        )
          return false;
        console.log(
          `MPV input ${source.w} × ${source.h}, GPU frame ${frame.w} × ${frame.h}`,
        );
        return true;
      }
    }
  } finally {
    clearTimeout(timeout);
    lines.close();
    socket.destroy();
  }
  return false;
}

for (let attempt = 0; attempt < 30; attempt++) {
  if (await check().catch(() => false)) {
    console.log("MPV reports the selected file and configured GPU output.");
    process.exit(0);
  }
  await wait(1000);
}
throw new Error(
  "MPV did not confirm the selected media and GPU output. Check both service logs.",
);
