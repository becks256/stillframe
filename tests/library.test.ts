import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createApp } from "../server/app.js";
import { config } from "../server/config.js";
import { uploads } from "../shared/schema.js";

const password = "private-test-password";
const headers = { "x-stillframe": "1" };
async function setup(t: TestContext, overrides: Record<string, string> = {}) {
  const data = await mkdtemp(join(tmpdir(), "stillframe-"));
  const options = config({
    FRAME_PASSWORD: password,
    DATA_DIR: data,
    ...overrides,
  });
  const app = await createApp(options, false);
  t.after(async () => {
    await app.close();
    await rm(data, { recursive: true, force: true });
  });
  const login = await app.inject({
    method: "POST",
    url: "/api/login",
    headers,
    payload: { password },
  });
  assert.equal(login.statusCode, 200, login.body);
  assert.match(
    login.headers["set-cookie"] as string,
    /HttpOnly; (Secure; )?SameSite=Strict/i,
  );
  const auth = { ...headers, cookie: "stillframe=" + login.cookies[0].value };
  function upload(files: [string, Buffer][]) {
    const parts = files.flatMap(([filename, bytes]) => [
      Buffer.from(
        '--frame-boundary\r\nContent-Disposition: form-data; name="files"; filename="' +
          filename +
          '"\r\nContent-Type: application/octet-stream\r\n\r\n',
      ),
      bytes,
      Buffer.from("\r\n"),
    ]);
    return app.inject({
      method: "POST",
      url: "/api/media",
      headers: {
        ...auth,
        "content-type": "multipart/form-data; boundary=frame-boundary",
      },
      payload: Buffer.concat([...parts, Buffer.from("--frame-boundary--\r\n")]),
    });
  }
  return { data, app, auth, upload, options };
}

async function sample(dir: string, ext: string) {
  const path = join(dir, "sample." + ext);
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-filter_threads",
    "1",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=64x48:duration=0.5",
    "-threads",
    "1",
    "-frames:v",
    ["mp4", "webm", "gif"].includes(ext) ? "5" : "1",
    path,
  ]);
  return readFile(path);
}

test("private sessions and same-origin writes", async (t) => {
  const { app, auth } = await setup(t);
  assert.equal((await app.inject("/api/state")).statusCode, 401);
  assert.equal((await app.inject("/api/media/abc")).statusCode, 401);
  assert.equal(
    (
      await app.inject({
        method: "POST",
        url: "/api/login",
        payload: { password },
      })
    ).statusCode,
    403,
  );
  assert.equal(
    (
      await app.inject({
        method: "POST",
        url: "/api/logout",
        headers: { ...auth, origin: "https://example.org" },
      })
    ).statusCode,
    403,
  );
  assert.equal(
    (await app.inject({ method: "POST", url: "/api/logout", headers: auth }))
      .statusCode,
    200,
  );
  assert.equal(
    (await app.inject({ url: "/api/state", headers: auth })).statusCode,
    401,
  );
});

test("the preparation password allows preloading but cannot authorize either reset", async (t) => {
  const { app, auth } = await setup(t, { NETWORK: "off" });
  const state = () => app.inject({ url: "/api/state", headers: auth });
  const reset = (path: string, payload: object) =>
    app.inject({
      url: "/api/reset/" + path,
      method: "POST",
      headers: auth,
      payload,
    });
  assert.equal((await state()).json().device.network, null);
  assert.equal((await reset("network", {})).statusCode, 409);
  assert.equal((await reset("factory/code", { password })).statusCode, 409);
  assert.equal(
    (await reset("factory", { code: "357924", confirmation: "ERASE" }))
      .statusCode,
    403,
  );
  assert.equal((await state()).statusCode, 200);
});

test("real media import, original bytes, previews, byte ranges, rename and delete", async (t) => {
  const { data, app, auth, upload, options } = await setup(t);
  const files: [string, Buffer][] = [];
  for (const ext of ["jpeg", "png", "webp", "gif", "mp4", "webm"]) {
    files.push(["../trip." + ext, await sample(data, ext)]);
  }
  const response = await upload(files);
  assert.equal(response.statusCode, 201, response.body);
  const { media } = uploads.parse(response.json());
  assert.equal(media.length, 6);
  for (const [index, item] of media.entries()) {
    const url = "/api/media/" + item.id;
    assert.equal(item.name, "trip");
    assert.equal(item.width, 64);
    assert.deepEqual(
      (await app.inject({ url, headers: auth })).rawPayload,
      files[index][1],
    );
    const thumb = await app.inject({ url: url + "/preview", headers: auth });
    assert.equal(thumb.headers["content-type"], "image/jpeg");
    assert.equal(thumb.rawPayload[0], 255);
  }
  const url = "/api/media/" + media[4].id;
  const range = await app.inject({
    url,
    headers: { ...auth, range: "bytes=2-7" },
  });
  assert.equal(range.statusCode, 206);
  assert.deepEqual(range.rawPayload, files[4][1].subarray(2, 8));
  const patch = (name: string) =>
    app.inject({ method: "PATCH", url, headers: auth, payload: { name } });
  assert.equal((await patch("../escape")).statusCode, 400);
  assert.equal((await patch("Our trip")).json().name, "Our trip");
  assert.equal(
    (await app.inject({ method: "DELETE", url, headers: auth })).statusCode,
    200,
  );
  assert.equal((await app.inject({ url, headers: auth })).statusCode, 404);
  assert.equal((await readdir(join(data, "media"))).length, 5);
  await app.close();
  const restored = await createApp(options, false);
  await restored.close();
  assert.equal(
    JSON.parse(await readFile(join(data, "catalog.json"), "utf8")).media.length,
    5,
  );
});

test("bad signatures, unsupported formats, limits and batch rollback", async (t) => {
  const { data, upload } = await setup(t, {
    MAX_UPLOAD_MB: "0.01",
    MAX_FILES: "2",
  });
  const png = await sample(data, "png");
  assert.equal((await upload([["x.gif", png]])).statusCode, 415);
  assert.equal(
    (
      await upload([
        ["x.png", png],
        ["a.svg", png],
      ])
    ).statusCode,
    415,
  );
  assert.equal(
    (await upload([["x.jpg", Buffer.alloc(20000)]])).statusCode,
    413,
  );
  assert.equal(
    (
      await upload([
        ["x.png", png],
        ["x.png", png],
        ["x.png", png],
      ])
    ).statusCode,
    413,
  );
  for (const dir of ["media", "previews"])
    assert.deepEqual(await readdir(join(data, dir)), []);
});

test("playlist and settings routes validate references, control playback, reorder and remove references", async (t) => {
  const { app, auth, upload, data } = await setup(t);
  const file = await sample(data, "png");
  const result = await upload([
    ["one.png", file],
    ["two.png", file],
  ]);
  const items = uploads.parse(result.json()).media.map((item) => item.id);
  const url = "/api/playlists";
  const call = (
    method: "POST" | "PUT" | "DELETE",
    url: string,
    payload?: object,
  ) => app.inject({ method, url, headers: auth, payload });
  const state = async () =>
    (await app.inject({ url: "/api/state", headers: auth })).json();
  const input = {
    items,
    name: "Travel",
    shuffle: false,
    duration: null,
    repeat: true,
  };
  assert.equal(
    (await call("POST", url, { ...input, items: [items[0], items[0]] }))
      .statusCode,
    400,
  );
  const list = (await call("POST", url, input)).json();
  const settings = {
    ...(await state()).settings,
    defaultPlaylist: list.id,
    scale: "fill",
  };
  assert.equal((await call("PUT", "/api/settings", settings)).statusCode, 200);
  assert.equal(
    (await call("PUT", "/api/settings", { ...settings, duration: 0 }))
      .statusCode,
    400,
  );
  assert.equal(
    (
      await call("POST", "/api/playback", {
        action: "run",
        command: "anything",
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (await call("POST", "/api/playback", { action: "playlist", id: list.id }))
      .statusCode,
    200,
  );
  const path = url + "/" + list.id;
  const reversed = [...items].reverse();
  assert.equal(
    (await call("PUT", path, { ...input, items: reversed })).statusCode,
    200,
  );
  assert.deepEqual((await state()).playback.order, reversed);
  await call("POST", "/api/playback", { action: "next" });
  assert.equal((await state()).playback.mediaId, items[1]);
  await call("DELETE", "/api/media/" + items[1]);
  assert.deepEqual((await state()).playlists[0].items, items.slice(0, 1));
  assert.equal((await call("PUT", path, input)).statusCode, 400);
  await call("DELETE", path);
  const end = await state();
  assert.equal(end.settings.defaultPlaylist, null);
  assert.equal(end.playback.playlistId, null);
  assert.equal(end.playlists.length, 0);
});

test("private-network guard, invalid passwords, throttling and dead sessions", async (t) => {
  const { app, auth, options } = await setup(t, { SECURE_COOKIE: "true" });
  const request = { method: "POST" as const, url: "/api/login", headers };
  const login = await app.inject({ ...request, payload: { password } });
  assert.equal(login.cookies[0].secure, true);
  assert.equal(
    (
      await app.inject({
        url: "/api/state",
        remoteAddress: "203.0.113.9",
        headers: auth,
      })
    ).statusCode,
    403,
  );
  for (let i = 0; i < 6; i++) {
    assert.equal(
      (await app.inject({ ...request, payload: { password: "incorrect" } }))
        .statusCode,
      401,
    );
  }
  assert.equal(
    (await app.inject({ ...request, payload: { password } })).statusCode,
    429,
  );
  await app.close();
  const restart = await createApp(options, false);
  t.after(() => restart.close());
  assert.equal(
    (await restart.inject({ url: "/api/state", headers: auth })).statusCode,
    401,
  );
});

test("upload exactly at the byte limit succeeds and files outside the API stay private", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "frame-limit-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const png = await sample(dir, "png");
  const { upload, app } = await setup(t, {
    MAX_UPLOAD_MB: String(png.length / 1024 ** 2),
  });
  const response = await upload([["boundary.png", png]]);
  assert.equal(response.statusCode, 201, response.body);
  const item = uploads.parse(response.json()).media[0];
  assert.equal(
    (await app.inject("/api/media/" + item.id + "/preview")).statusCode,
    401,
  );
  assert.equal((await app.inject("/" + item.id + ".png")).statusCode, 404);
  assert.equal(
    (await upload([["plus-one.png", Buffer.concat([png, Buffer.from([0])])]]))
      .statusCode,
    413,
  );
});

test("the server expires a session after twelve hours even if its cookie is retained", async (t) => {
  const { app, auth } = await setup(t);
  const later = Date.now() + 12 * 3600 * 1000;
  t.mock.method(Date, "now", () => later);
  assert.equal(
    (await app.inject({ url: "/api/state", headers: auth })).statusCode,
    401,
  );
});

test("the library quota includes earlier imports and rejects a partial batch", async (t) => {
  const sampleDir = await mkdtemp(join(tmpdir(), "frame-quota-"));
  t.after(() => rm(sampleDir, { recursive: true, force: true }));
  const png = await sample(sampleDir, "png");
  const { data, upload } = await setup(t, {
    MAX_STORAGE_MB: String((2 * png.length) / 1024 ** 2),
  });
  assert.equal((await upload([["a.png", png]])).statusCode, 201);
  assert.equal(
    (
      await upload([
        ["b.png", png],
        ["c.png", png],
      ])
    ).statusCode,
    507,
  );
  assert.equal((await readdir(join(data, "media"))).length, 1);
  assert.equal((await upload([["d.png", png]])).statusCode, 201);
  assert.equal((await upload([["e.png", png]])).statusCode, 507);
});
