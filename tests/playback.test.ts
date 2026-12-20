import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import type { FastifyBaseLogger } from "fastify";
import {
  MockPlayer,
  type PlayerEvents,
} from "../server/playback/controller.js";
import { Engine } from "../server/playback/engine.js";
import {
  control,
  deleteMedia,
  playList,
  step,
} from "../server/playback/queue.js";
import { Store } from "../server/store.js";
import type { Media, Playlist } from "../shared/schema.js";

const media = ["A", "B", "C"].map<Media>((name) => ({
  name,
  id: randomUUID(),
  kind: "photo",
  ext: "png",
  bytes: 100,
  added: new Date().toISOString(),
  width: 12,
  height: 20,
  seconds: null,
}));
const list: Playlist = {
  id: randomUUID(),
  items: media.map((m) => m.id),
  name: "Trip",
  duration: 1,
  shuffle: false,
  repeat: true,
};

class TestPlayer extends MockPlayer {
  events!: PlayerEvents;
  start(events: PlayerEvents) {
    this.events = events;
    super.start(events);
  }
}
const logger = { info() {}, error() {} } as unknown as FastifyBaseLogger;

test("ordered and shuffled cycles, manual navigation, cleanup and non-repeat", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "still-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = await Store.open(root);
  await store.update((state) => {
    state.media = media;
    state.playlists = [structuredClone(list)];
    playList(state, state.playlists[0]);
  });
  const state = structuredClone(store.current);
  step(state, -1);
  assert.equal(state.playback.mediaId, media[2].id);
  step(state, 1, true);
  assert.equal(state.playback.mediaId, media[0].id);
  playList(state, { ...list, shuffle: true });
  assert.deepEqual(new Set(state.playback.order), new Set(list.items));
  assert.notEqual(state.playback.mediaId, media[0].id);
  state.playlists[0].repeat = false;
  playList(state, state.playlists[0]);
  deleteMedia(state, media[0].id);
  assert.equal(state.playback.mediaId, media[1].id);
  assert.deepEqual(state.playlists[0].items, list.items.slice(1));
  step(state, 1, true);
  step(state, 1, true);
  assert.equal(state.playback.mediaId, null);
  assert.equal(state.playback.playlistId, null);
});

test("slideshow keeps remaining photo time on pause and restores after disconnect and restart", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "still-"));
  const store = await Store.open(root);
  const player = new TestPlayer();
  const engine = new Engine(store, root, player, logger);
  t.after(async () => {
    engine.close();
    await rm(root, { recursive: true, force: true });
  });
  await store.update((state) => {
    state.media = media;
    state.playlists = [list];
    state.settings.defaultPlaylist = list.id;
  });
  await engine.start();
  await engine.sync();
  assert.equal(player.path, join(root, media[0].id + ".png"));
  await wait(520);
  await store.update((s) => control(s, { action: "pause" }));
  await engine.sync();
  await wait(710);
  assert.equal(store.current.playback.mediaId, media[0].id);
  await store.update((s) => control(s, { action: "play" }));
  await engine.sync();
  await wait(780);
  assert.equal(store.current.playback.mediaId, media[1].id);
  player.events.connected(false);
  await wait(1100);
  assert.equal(store.current.playback.mediaId, media[1].id);
  player.path = null;
  player.events.connected(true);
  await engine.sync();
  assert.equal(player.path, join(root, media[1].id + ".png"));
  engine.close();
  const restored = await Store.open(root);
  assert.deepEqual(restored.current.playback, store.current.playback);
  await restored.update((s) => {
    s.settings.autoplay = false;
  });
  const next = new TestPlayer();
  const restart = new Engine(restored, root, next, logger);
  await restart.start();
  await restart.sync();
  assert.equal(next.path, player.path);
  assert.equal(next.paused, true);
  restart.close();
});

test("atomic updates serialize, reject invalid state, preserve existing data and fail closed on corruption", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "still-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = await Store.open(dir);
  await Promise.all(
    media.map((item) =>
      store.update((state) => {
        state.media.push(item);
      }),
    ),
  );
  await assert.rejects(
    store.update((state) => {
      state.settings.duration = -1;
    }),
  );
  assert.deepEqual((await Store.open(dir)).current.media, media);
  await writeFile(join(dir, "catalog.json"), "{");
  await assert.rejects(Store.open(dir), SyntaxError);
});

test("a small slideshow position survives reboot but cannot override a later manual choice", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "still-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = await Store.open(dir);
  await store.update((state) => {
    state.media = media;
    state.playlists = [list];
    playList(state, list);
  });
  const original = await readFile(join(dir, "catalog.json"), "utf8");
  const first = store.current;
  await store.move(first, media[1].id);
  assert.equal((await Store.open(dir)).current.playback.mediaId, media[1].id);
  assert.equal(await readFile(join(dir, "catalog.json"), "utf8"), original);
  assert.equal(await store.move(first, media[2].id), false);
  await store.update((state) => playList(state, list));
  assert.equal((await Store.open(dir)).current.playback.mediaId, media[0].id);
});

test("setup cards preserve selection, recovery overlays playing media and rotation persists", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "still-"));
  const store = await Store.open(root);
  const player = new TestPlayer();
  const engine = new Engine(store, root, player, logger);
  t.after(async () => {
    engine.close();
    await rm(root, { recursive: true, force: true });
  });
  await store.update((state) => {
    state.media = media;
    state.playlists = [list];
    state.settings.orientation = 90;
    state.settings.scale = "fill";
    playList(state, list);
  });
  const image = join(root, "screen.png");
  const overlay = { path: join(root, "panel.bgra"), width: 600, height: 420 };
  engine.present({ image });
  await engine.start();
  await engine.sync();
  assert.equal(player.path, image);
  assert.equal(player.mode, "fit");
  assert.equal(player.rotation, 90);
  assert.equal(store.current.playback.mediaId, media[0].id);
  engine.present({ image, overlay });
  await engine.sync();
  assert.equal(player.mode, "fill");
  assert.deepEqual(player.panel, overlay);
  assert.ok(player.path?.endsWith(media[0].id + ".png"));
  player.events.ended();
  for (let i = 0; i < 50 && !player.path?.endsWith(media[1].id + ".png"); i++)
    await wait(10);
  assert.ok(player.path?.endsWith(media[1].id + ".png"));
  engine.present();
  await engine.sync();
  assert.equal(player.panel, undefined);
  assert.equal((await Store.open(root)).current.settings.orientation, 90);
});
