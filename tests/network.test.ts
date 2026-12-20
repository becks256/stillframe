import assert from "node:assert/strict";
import test from "node:test";
import jsQR from "jsqr";
import {
  parseScan,
  homeAddress,
  homeId,
  operation,
  setupId,
} from "../server/network/manager.js";
import { renderCard } from "../server/playback/cards.js";

test("scan handles punctuation, hidden networks, duplicates and multiple access points", () => {
  assert.deepEqual(
    parseScan("Kitchen:61\n:90\nLounge: 5G:90\nKitchen:72\nnoise\n"),
    [
      { ssid: "Lounge: 5G", signal: 90 },
      { ssid: "Kitchen", signal: 72 },
    ],
  );
});

test("verification requires a lease on the managed station profile", () => {
  assert.equal(homeAddress(homeId + "\n192.168.2.23/24\n"), "192.168.2.23");
  for (const value of [
    setupId + "\n10.42.0.1/24",
    homeId + "\n169.254.3.4/16",
    homeId,
    "",
  ]) {
    assert.equal(homeAddress(value), null);
  }
});

test("network requests allow only fixed operations and validated credentials", () => {
  const credentials = { ssid: "a:;z", password: " pa\\ss word " };
  const join = { action: "join", credentials };
  assert.ok(operation.safeParse(join).success);
  assert.ok(!operation.safeParse({ ...join, device: "eth0" }).success);
  assert.ok(!operation.safeParse({ action: "exec" }).success);
  for (const password of ["abc", "secret12\n[connection]", "x".repeat(64)]) {
    assert.ok(
      !operation.safeParse({
        ...join,
        credentials: { ...credentials, password },
      }).success,
    );
  }
  assert.ok(
    !operation.safeParse({
      ...join,
      credentials: { ...credentials, ssid: "⛰".repeat(16) },
    }).success,
  );
});

function scan({ pixels, width, height }: ReturnType<typeof renderCard>) {
  const rgba = new Uint8ClampedArray(
    pixels.buffer,
    pixels.byteOffset,
    pixels.byteLength,
  );
  return jsQR.default(rgba, width, height)?.data;
}

test("the full HDMI setup screen and rotated recovery panels scan as the setup network", () => {
  const card = {
    kind: "setup" as const,
    code: "012345",
    recovery: false,
    failed: false,
    hotspot: {
      ssid: "PictureFrame-ABCDEF00",
      password: "abcde123456789ab",
      networks: [],
    },
  };
  const credentials = "WIFI:T:WPA;S:PictureFrame-ABCDEF00;P:abcde123456789ab;;";
  const setup = renderCard(card);
  assert.deepEqual([setup.width, setup.height], [1920, 1080]);
  assert.equal(scan(setup), credentials);
  for (const angle of [0, 90, 180, 270]) {
    const panel = renderCard({ ...card, recovery: true }, true, angle);
    assert.deepEqual(
      [panel.width, panel.height],
      angle % 180 ? [600, 420] : [420, 600],
    );
    assert.equal(scan(panel), credentials);
  }
});

test("the management QR opens the frame hostname even when a fallback IP is shown", () => {
  const url = "http://pictureframe-abcdef00.local:8080/";
  for (const ipUrl of ["http://192.168.100.100:8080/", null]) {
    assert.equal(scan(renderCard({ kind: "home", url, ipUrl })), url);
  }
});
