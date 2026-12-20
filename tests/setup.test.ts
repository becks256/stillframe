import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createApp } from "../server/app.js";
import { MonitorChallenge } from "../server/factory.js";
import { config } from "../server/config.js";
import {
  mockCode,
  MockNetwork,
  type Hotspot,
} from "../server/network/adapter.js";
import { Provisioning, type Screen } from "../server/network/provisioning.js";
import { Store } from "../server/store.js";
import type { Phase } from "../shared/schema.js";

const home = { ssid: "My House", password: "private-wifi-secret" };
const first = {
  ...home,
  frameName: "Sun room",
  ownerPassword: "owner-password",
};

test("first pairing, failed handoff, sign-in, recovery and two distinct resets", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "frame-"));
  const options = config({ DATA_DIR: dir });
  let app = await createApp(options, false);
  t.after(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });
  const call = (url: string, payload?: object, cookie = "") =>
    app.inject({
      url: "/api/" + url,
      method: payload ? "POST" : "GET",
      payload,
      headers: { "x-stillframe": "1", cookie },
    });
  async function waitFor(phase: Phase) {
    for (let i = 0; i < 100; i++) {
      const status = (await call("setup")).json();
      if (status.phase === phase) return status;
      await delay(20);
    }
    assert.fail("Did not reach " + phase);
  }
  async function pair() {
    const result = await call("setup/pair", { code: mockCode });
    assert.equal(result.json().phase, "provisioning");
    return "pair=" + result.cookies[0].value;
  }
  async function login(password = first.ownerPassword) {
    const result = await call("login", { password });
    assert.equal(result.statusCode, 200);
    return "stillframe=" + result.cookies[0].value;
  }

  assert.deepEqual((await call("setup")).json(), {
    phase: "unconfigured",
    recovery: false,
    paired: false,
    message: null,
  });
  assert.equal((await call("setup/networks")).statusCode, 401);
  assert.equal((await call("setup/pair", { code: "000000" })).statusCode, 401);
  assert.equal((await call("setup/connect", first)).statusCode, 401);
  const ticket = await pair();
  assert.equal(
    (await call("setup/networks", undefined, ticket)).json()[0].ssid,
    "Maple House",
  );
  assert.equal(
    (await call("setup/connect", { ...first, password: "wrongpass" }, ticket))
      .statusCode,
    202,
  );
  assert.equal((await call("setup/connect", first, ticket)).statusCode, 401);
  assert.match((await waitFor("unconfigured")).message, /try again/);
  assert.equal(
    (await call("setup/connect", first, await pair())).statusCode,
    202,
  );
  await waitFor("connected");
  assert.equal((await call("setup/pair", { code: mockCode })).statusCode, 403);
  for (const file of ["catalog.json", "owner.json"]) {
    const content = await readFile(join(dir, file), "utf8");
    for (const secret of [first.password, first.ownerPassword, first.ssid])
      assert.ok(!content.includes(secret));
  }
  await app.close();
  app = await createApp(options, false);
  const owner = await login();
  const state = (cookie: string) => call("state", undefined, cookie);
  const paired = (await state(owner)).json();
  assert.equal(paired.settings.frameName, first.frameName);
  assert.ok(paired.device.network.url);
  assert.equal((await call("display/qr", {}, owner)).statusCode, 200);
  const sample = await readFile("web/src/lake.webp");
  const upload = await app.inject({
    method: "POST",
    url: "/api/media",
    headers: {
      cookie: owner,
      "x-stillframe": "1",
      "content-type": "multipart/form-data; boundary=sample",
    },
    payload: Buffer.concat([
      Buffer.from(
        '--sample\r\nContent-Disposition: form-data; name="files"; filename="lake.webp"\r\nContent-Type: image/webp\r\n\r\n',
      ),
      sample,
      Buffer.from("\r\n--sample--\r\n"),
    ]),
  });
  assert.equal(upload.statusCode, 201);
  const id = upload.json().media[0].id;
  await call(
    "playlists",
    {
      name: "Preloads",
      items: [id],
      shuffle: false,
      repeat: true,
      duration: null,
    },
    owner,
  );
  assert.equal((await call("reset/network", {}, owner)).statusCode, 202);
  assert.equal((await waitFor("recovery")).recovery, true);
  assert.equal((await state(owner)).statusCode, 401);
  assert.equal(
    (await call("media/" + id + "/preview", undefined, owner)).statusCode,
    401,
  );
  assert.equal(
    (await call("login", { password: first.ownerPassword })).statusCode,
    401,
  );
  const recoveryTicket = await pair();
  assert.equal(
    (await call("setup/connect", first, recoveryTicket)).statusCode,
    400,
  );
  assert.equal(
    (await call("setup/connect", home, recoveryTicket)).statusCode,
    202,
  );
  await waitFor("connected");
  assert.equal((await state(owner)).statusCode, 401);
  const fresh = await login();
  assert.deepEqual((await state(fresh)).json().playlists[0].items, [id]);
  const request = join(dir, "mock-run/stillframe-request");
  await mkdir(request, { recursive: true });
  const codeRoute = "reset/factory/code";
  const password = { password: first.ownerPassword };
  const confirm = { code: "357924", confirmation: "ERASE" };
  assert.equal((await call(codeRoute, password)).statusCode, 401);
  assert.equal(
    (await call(codeRoute, { password: "bogus" }, fresh)).statusCode,
    401,
  );
  assert.equal(
    (await call("reset/factory", { ...password, confirmation: "ERASE" }, fresh))
      .statusCode,
    400,
  );
  assert.equal((await call("reset/factory", confirm, fresh)).statusCode, 403);
  const challenge = await call(codeRoute, password, fresh);
  assert.deepEqual(challenge.json(), { ok: true });
  assert.equal(
    (
      await app.inject({
        url: "/api/" + codeRoute,
        method: "DELETE",
        headers: { "x-stillframe": "1", cookie: fresh },
      })
    ).statusCode,
    200,
  );
  assert.equal((await call("reset/factory", confirm, fresh)).statusCode, 403);
  assert.equal((await call(codeRoute, password, fresh)).statusCode, 200);
  assert.equal(
    (await call("reset/factory", confirm, await login())).statusCode,
    403,
  );
  assert.equal(
    (await call("reset/factory", { code: "357924" }, fresh)).statusCode,
    400,
  );
  assert.equal(
    (await call("reset/factory", { ...confirm, code: "000000" }, fresh))
      .statusCode,
    403,
  );
  assert.equal((await call("reset/factory", confirm, fresh)).statusCode, 403);
  assert.equal((await state(fresh)).json().media.length, 1);
  assert.equal((await call(codeRoute, password, fresh)).statusCode, 200);
  assert.equal((await call("reset/factory", confirm, fresh)).statusCode, 202);
  assert.equal(await readFile(join(request, "restore"), "utf8"), "");
  assert.equal((await call("reset/network", {}, fresh)).statusCode, 409);
  // A preflight rejection by the independent service must not erase anything.
  const output = join(dir, "mock-run/stillframe-restore");
  await mkdir(output);
  await writeFile(join(output, "error"), "integrity");
  await rm(join(request, "restore"));
  for (let i = 0; i < 100; i++) {
    if (!(await call("reset/factory", undefined, fresh)).json().checking) break;
    await delay(20);
  }
  assert.match(
    (await call("reset/factory", undefined, fresh)).json().error,
    /damaged/,
  );
  assert.equal((await call("reset/factory", confirm, fresh)).statusCode, 403);
  await rm(join(dir, "previews", id + ".jpg"));
  assert.equal(
    (await call("media/" + id + "/preview", undefined, fresh)).statusCode,
    200,
  );
  assert.deepEqual((await state(fresh)).json().playlists[0].items, [id]);

  const access = await call("access/code", {});
  assert.deepEqual(access.json(), { ok: true });
  const client = "recovery=" + access.cookies[0].value;
  const recover = { code: "357924", newPassword: "new-management-password" };
  assert.equal((await call("access/recover", recover)).statusCode, 403);
  assert.equal((await call("access/recover", recover, client)).statusCode, 200);
  assert.equal((await call("access/recover", recover, client)).statusCode, 403);
  assert.equal((await state(fresh)).statusCode, 401);
  const next = await login(recover.newPassword);
  assert.equal((await call("reset/network", {}, next)).statusCode, 202);
  await waitFor("recovery");
  assert.equal((await call("access/code", {})).statusCode, 401);
  const changed = { ...home, newPassword: "recovered-during-pairing" };
  const verifier = await readFile(join(dir, "owner.json"), "utf8");
  assert.equal(
    (
      await call(
        "setup/connect",
        { ...changed, password: "wrongpass" },
        await pair(),
      )
    ).statusCode,
    202,
  );
  assert.match((await waitFor("recovery")).message, /try again/);
  assert.equal(await readFile(join(dir, "owner.json"), "utf8"), verifier);
  assert.equal(
    (await call("setup/connect", changed, await pair())).statusCode,
    202,
  );
  await waitFor("connected");
  assert.equal(
    (await call("login", { password: recover.newPassword })).statusCode,
    401,
  );
  assert.deepEqual(
    (await state(await login(changed.newPassword))).json().playlists[0].items,
    [id],
  );
});

test("monitor codes are bound to a single session, single use and two-minute expiry", (t) => {
  const challenge = new MonitorChallenge();
  const code = challenge.issue("owner");
  assert.match(code, /^\d{6}$/);
  assert.ok(!challenge.consume("other", code));
  assert.ok(challenge.consume("owner", code));
  assert.ok(!challenge.consume("owner", code));
  const expired = challenge.issue("owner");
  const later = Date.now() + 120_001;
  t.mock.method(Date, "now", () => later);
  assert.ok(!challenge.consume("owner", expired));
});

test(
  "first boot shows progress while Wi-Fi starts and retries until pairing is ready",
  { timeout: 3000 },
  async (t) => {
    const data = await mkdtemp(join(tmpdir(), "frame-"));
    const network = new MockNetwork();
    const scan = Promise.withResolvers<Hotspot>();
    t.mock
      .method(network, "hotspot")
      .mock.mockImplementationOnce(() => scan.promise);
    const screens: Screen[] = [];
    const options = config({
      DATA_DIR: data,
      NETWORK: "nm",
      FRAME_ID: "ABCDEF12",
    });
    const setup = new Provisioning(
      options,
      await Store.open(data),
      network,
      (card) => screens.push(card),
    );
    t.after(async () => {
      setup.close();
      await rm(data, { recursive: true, force: true });
    });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    await setup.start();
    assert.equal(setup.phase, "connecting");
    assert.deepEqual(screens, [{ kind: "starting", retrying: false }]);
    assert.throws(() => setup.pair("000000"), /six digits/);
    scan.reject(new Error("Radio not ready"));
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(screens.at(-1), { kind: "starting", retrying: true });
    t.mock.timers.tick(15_000);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(setup.phase, "unconfigured");
    const welcome = screens.at(-1);
    assert.ok(welcome?.kind === "setup");
    assert.equal(welcome.failed, false);
    assert.ok(setup.pair(welcome.code));
  },
);

test("lost LAN retries three times before recovery and pairing expires", async (t) => {
  const data = await mkdtemp(join(tmpdir(), "frame-"));
  const store = await Store.open(data);
  const network = new MockNetwork();
  const screens: Screen[] = [];
  const setup = new Provisioning(
    config({ DATA_DIR: data }),
    store,
    network,
    (s) => screens.push(s),
  );
  t.after(async () => {
    setup.close();
    await rm(data, { recursive: true, force: true });
  });
  await setup.start();
  setup.connect(setup.pair(mockCode), first);
  for (let i = 0; i < 100 && !setup.management; i++) await delay(20);
  assert.equal(setup.phase, "connected");
  setup.close();
  network.connected = false;
  const retry = t.mock.method(network, "reconnect");
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const restart = new Provisioning(
    config({ DATA_DIR: data }),
    store,
    network,
    (s) => screens.push(s),
  );
  t.after(() => restart.close());
  await restart.start();
  for (let i = 0; i < 3; i++) {
    assert.equal(restart.phase, "connecting");
    t.mock.timers.tick(20_000);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  assert.equal(retry.mock.calls.length, 3);
  assert.equal(restart.phase, "recovery");
  assert.equal(screens.at(-1)?.kind, "setup");
  const token = restart.pair(mockCode);
  t.mock.timers.tick(600_001);
  assert.equal(restart.status(token).phase, "recovery");
  assert.throws(() => restart.networks(token), /Pair/);
});

test("a dropped setup hotspot restarts and invalidates its pairing ticket", async (t) => {
  const data = await mkdtemp(join(tmpdir(), "frame-"));
  const network = new MockNetwork();
  const frames: Screen[] = [];
  const setup = new Provisioning(
    config({ DATA_DIR: data }),
    await Store.open(data),
    network,
    (card) => frames.push(card),
  );
  t.after(async () => {
    setup.close();
    await rm(data, { recursive: true, force: true });
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await setup.start();
  const ticket = setup.pair(mockCode);
  t.mock.method(network, "hotspotActive", async () => false);
  t.mock.timers.tick(30_000);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(frames.length, 2);
  assert.equal(setup.status(ticket).paired, false);
  assert.equal(setup.phase, "unconfigured");
});
