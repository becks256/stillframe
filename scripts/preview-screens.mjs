// Render examples from the installed layout without opening the live catalog or Wi-Fi profiles.
import { mkdirSync, writeFileSync } from "node:fs";
import { renderCard } from "../dist/server/playback/cards.js";

const setup = {
  kind: "setup",
  failed: false,
  recovery: false,
  code: "246810",
  hotspot: {
    ssid: "PictureFrame-A4F218BC",
    password: "b96c45f04712fbd2",
    networks: [],
  },
};
const home = {
  kind: "home",
  url: "http://pictureframe-a4f218bc.local:8080/",
  ipUrl: "http://192.168.100.218:8080/",
};

const directory = new URL("../dist/previews/", import.meta.url);
mkdirSync(directory, { recursive: true });
for (const [name, image] of [
  ["welcome", renderCard(setup)],
  ["management", renderCard(home)],
  ["recovery", renderCard({ ...setup, recovery: true }, true)],
]) {
  writeFileSync(new URL(name + ".png", directory), image.asPng());
}
console.log("Rendered sample HDMI screens in dist/previews/");
