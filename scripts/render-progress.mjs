import { mkdirSync, writeFileSync } from "node:fs";
import { renderCard } from "../dist/server/playback/cards.js";

mkdirSync("dist/progress", { recursive: true });
for (const step of [
  "checking",
  "release",
  "photos",
  "network",
  "ready",
  "retry",
]) {
  writeFileSync(
    "dist/progress/" + step + ".png",
    renderCard({ kind: "progress", step }).asPng(),
  );
}
