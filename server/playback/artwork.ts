import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import QRCode from "qrcode";
import type { Screen } from "../network/provisioning.js";

type Card = NonNullable<Screen>;
type Setup = Extract<Card, { kind: "setup" }>;

// Vite copies the same public assets to dist/web for the installed release.
const web = fileURLToPath(new URL("../../web/", import.meta.url));
const assets = existsSync(join(web, "frame.svg")) ? web : join(web, "public");
const fonts = [500, 700].map((weight) =>
  join(assets, "display", "dm-sans-" + weight + ".ttf"),
);
const ink = "#132f30";
const teal = "#116b61";
const muted = "#466465";
const white = "#ffffff";

function image(name: string, width: number, height: number) {
  const svg = readFileSync(join(assets, name)).toString("base64");
  return `<image width="${width}" height="${height}" xlink:href="data:image/svg+xml;base64,${svg}"/>`;
}

const landscape = image("display/landscape.svg", 1920, 1080);
const logo = image("frame.svg", 80, 80);

function text(
  label: string,
  x: number,
  y: number,
  size: number,
  color = ink,
  bold = false,
  anchor = "start",
) {
  const value = label.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
  const spacing = bold ? -size * 0.035 : 0;
  return `<text x="${x}" y="${y}" fill="${color}" font-size="${size}" font-weight="${bold ? 700 : 500}"
    text-anchor="${anchor}" letter-spacing="${spacing}">${value}</text>`;
}

function brand(x: number, y: number, scale = 1) {
  return `<g transform="translate(${x} ${y}) scale(${scale})">${logo}${text("Stillframe", 94, 57, 50, ink, true)}</g>`;
}

function birds(x: number) {
  return `<g transform="translate(${x} 590)" fill="#527e78">
    <path id="swift" transform="translate(0 46) rotate(-9) scale(.85)" d="M0 0q14-2 24 8Q32-4 51-5 32 1 25 15 15 5 0 0Z"/>
    <use xlink:href="#swift" transform="translate(65 -28) rotate(14) scale(.7)"/>
    <use xlink:href="#swift" transform="translate(96 39) scale(.54)"/>
  </g>`;
}

function qr(value: string, x: number, y: number, size: number) {
  const grid = QRCode.create(value, { errorCorrectionLevel: "M" }).modules;
  // Whole pixels per module and a quiet zone of at least four modules on every side.
  const scale = Math.floor(size / (grid.size + 8));
  const inset = Math.floor((size - grid.size * scale) / 2);
  let path = "";
  for (let row = 0; row < grid.size; row++) {
    for (let col = 0; col < grid.size; col++) {
      if (grid.get(row, col)) path += "M" + col + " " + row + "h1v1h-1Z";
    }
  }
  return `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="20" fill="white"/>
    <path transform="translate(${x + inset}, ${y + inset}) scale(${scale})" fill="#0a3031" d="${path}"/>`;
}

function wifi(card: Setup) {
  const { ssid, password } = card.hotspot;
  return "WIFI:T:WPA;S:" + ssid + ";P:" + password + ";;";
}

function digits(code: string, x: number, y: number, scale = 1) {
  return (
    `<g transform="translate(${x} ${y}) scale(${scale})">` +
    [...code]
      .map((n, i) => {
        const left = i * 94 + (i >= 3 ? 16 : 0);
        return (
          `<rect x="${left}" width="80" height="92" rx="17" fill="white" stroke="#cbded6" stroke-width="2"/>` +
          text(n, left + 40, 67, 60, teal, true, "middle")
        );
      })
      .join("") +
    "</g>"
  );
}

function step(number: number, y: number, title: string) {
  return (
    `<circle cx="166" cy="${y - 14}" r="28" fill="${teal}"/>` +
    text(String(number), 166, y - 3, 31, white, true, "middle") +
    text(title, 228, y, 42, ink, true)
  );
}

function qrCard(value: string, info: string) {
  return `<g transform="translate(1136 108)">
    <rect x="-6" y="12" width="652" height="778" rx="49" fill="#114d41" opacity=".05"/>
    <rect y="6" width="640" height="774" rx="44" fill="#114d41" opacity=".08"/>
    <rect width="640" height="774" rx="44" fill="white"/>
    ${qr(value, 12, 8, 616)}
    <path d="M54 616H586" stroke="#dce7e2" stroke-width="2"/>
    ${info}</g>`;
}

function setup(card: Setup) {
  const title = card.failed
    ? "Let’s try again"
    : card.recovery
      ? "Reconnect your frame"
      : "Welcome home";
  const hint = card.failed
    ? "Check your home Wi-Fi name and password."
    : "Use your phone’s camera and tap Join.";
  return (
    text(title, 134, 308, 88, ink, true) +
    `<path d="M166 410V699" stroke="#bcd4ca" stroke-width="3"/>` +
    step(1, 426, "Scan to join the frame’s Wi-Fi") +
    text(hint, 228, 478, 34, muted) +
    step(2, 568, "Open the setup page") +
    text("http://10.42.0.1:8080", 228, 620, 37, teal, true) +
    step(3, 710, "Enter your pairing code") +
    digits(card.code, 228, 746) +
    qrCard(
      wifi(card),
      text("Wi-Fi", 56, 674, 30, muted) +
        text(card.hotspot.ssid, 584, 674, 34, ink, true, "end") +
        text("Password", 56, 728, 30, muted) +
        text(card.hotspot.password, 584, 728, 34, ink, true, "end"),
    )
  );
}

function home(card: Extract<Card, { kind: "home" }>) {
  return (
    text("Your frame is ready", 134, 326, 88, ink, true) +
    text("Join your home Wi-Fi on your phone, then scan", 138, 416, 38, muted) +
    text("the QR code or open the address below.", 138, 469, 38, muted) +
    text("Frame address", 138, 580, 32, muted) +
    text(card.url, 138, 637, 40, teal, true) +
    (card.ipUrl
      ? text("Alternate address", 138, 716, 32, muted) +
        text(card.ipUrl, 138, 773, 40, teal, true)
      : "") +
    qrCard(
      card.url,
      text("Scan to manage your frame", 320, 710, 38, ink, true, "middle"),
    )
  );
}

function recoveryPanel(card: Setup) {
  return (
    `<rect width="420" height="600" rx="30" fill="#f1f7f1"/>` +
    brand(25, 17, 0.47) +
    text(
      card.failed ? "Let’s try again" : "Reconnect Wi-Fi",
      25,
      96,
      32,
      ink,
      true,
    ) +
    qr(wifi(card), 83, 112, 254) +
    text("Join " + card.hotspot.ssid, 210, 400, 24, ink, true, "middle") +
    text(
      "Password  " + card.hotspot.password,
      210,
      432,
      22,
      muted,
      false,
      "middle",
    ) +
    text("Open http://10.42.0.1:8080", 210, 476, 25, teal, true, "middle") +
    text("Enter the pairing code", 210, 513, 21, muted, false, "middle") +
    digits(card.code, 54, 527, 0.55)
  );
}

function artwork(card: Card) {
  switch (card.kind) {
    case "setup":
      return setup(card);
    case "home":
      return home(card);
    case "starting":
      return (
        text(
          card.retrying ? "Trying Wi-Fi again" : "Welcome home",
          134,
          465,
          88,
          ink,
          true,
        ) +
        text(
          card.retrying
            ? "The setup network isn’t ready yet. Your frame will keep trying."
            : "Starting the setup network. A QR code will appear here shortly.",
          138,
          560,
          42,
          muted,
        )
      );
    case "connecting":
      return (
        text("Joining Wi-Fi…", 134, 465, 88, ink, true) +
        text(
          "Reconnect your phone to home Wi-Fi, then scan the next code.",
          138,
          560,
          42,
          muted,
        )
      );
    case "factory":
    case "access": {
      const reset = card.kind === "factory";
      return (
        text(
          reset ? "Confirm factory reset" : "Recover frame access",
          134,
          325,
          82,
          ink,
          true,
        ) +
        text(
          reset
            ? "This will erase your changes and restore the original gift."
            : "Enter this code only if you asked to change your password.",
          138,
          412,
          42,
          muted,
        ) +
        digits(card.code, 138, 488, 1.65) +
        text("One use only. Expires in two minutes.", 138, 724, 38, muted)
      );
    }
    case "progress": {
      const titles = {
        checking: "Checking the factory copy",
        release: "Restoring the app",
        photos: "Restoring photos and playlists",
        network: "Preparing setup Wi-Fi",
        ready: "Restarting your frame",
        retry: "Restoration paused",
        rejected: "Reset canceled",
      };
      const detail =
        card.step === "rejected"
          ? "Your data is unchanged. See the message on your phone."
          : card.step === "retry"
            ? "Keep your frame on. Restoration will retry automatically."
            : "Please leave your frame plugged in. It will restart automatically.";
      return (
        text(titles[card.step], 134, 421, 79, ink, true) +
        text(detail, 138, 514, 42, muted) +
        ["checking", "release", "photos", "network", "ready"]
          .map(
            (step, i) =>
              `<rect x="${138 + i * 214}" y="607" width="196" height="14" rx="7" fill="${step === card.step ? teal : "#c3dcd0"}"/>`,
          )
          .join("")
      );
    }
  }
}

export function renderCard(card: Card, panel = false, angle = 0) {
  const w = panel ? 420 : 1920;
  const h = panel ? 600 : 1080;
  const sideways = angle === 90 || angle === 270;
  const width = sideways ? h : w;
  const height = sideways ? w : h;
  const sky = birds(card.kind === "setup" || card.kind === "home" ? 970 : 1420);
  const content =
    panel && card.kind === "setup"
      ? recoveryPanel(card)
      : landscape + sky + brand(134, 95) + artwork(card);
  return new Resvg(
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}">
    <g transform="translate(${width / 2} ${height / 2}) rotate(${angle}) translate(${-w / 2} ${-h / 2})" font-family="DM Sans 9pt">
    ${content}</g></svg>`,
    {
      font: {
        loadSystemFonts: false,
        fontFiles: fonts,
        defaultFontFamily: "DM Sans 9pt",
      },
    },
  ).render();
}
