import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  id,
  ok,
  playlist,
  playlistInput,
  type Catalog,
  type PlaylistInput,
} from "../shared/schema.js";
import type { Engine } from "./playback/engine.js";
import { getPlaylist, playList, select } from "./playback/queue.js";
import { Problem, type Store } from "./store.js";

const params = z.object({ id });

function checkItems(state: Catalog, input: PlaylistInput) {
  const ids = new Set(state.media.map((m) => m.id));
  if (input.items.some((id) => !ids.has(id)))
    throw new Problem(400, "Some items no longer exist.");
}

export function registerPlaylists(
  api: FastifyInstance,
  store: Store,
  engine: Engine,
) {
  api.post("/playlists", async (request, reply) => {
    const list = playlist.parse({
      ...playlistInput.parse(request.body),
      id: randomUUID(),
    });
    await store.update((state) => {
      checkItems(state, list);
      state.playlists.push(list);
    });
    reply.code(201);
    return list;
  });

  api.put("/playlists/:id", async (request) => {
    const { id } = params.parse(request.params);
    const list = playlist.parse({ ...playlistInput.parse(request.body), id });
    await store.update((state) => {
      checkItems(state, list);
      const previous = getPlaylist(state, id);
      Object.assign(previous, list);
      const playing = state.playback;
      if (playing.playlistId !== id) return;
      if (!list.items.length) return select(state, null);
      playList(state, list);
      if (playing.mediaId && list.items.includes(playing.mediaId))
        state.playback.mediaId = playing.mediaId;
      state.playback.paused = playing.paused;
    });
    await engine.sync();
    return list;
  });

  api.delete("/playlists/:id", async (request) => {
    const { id } = params.parse(request.params);
    await store.update((state) => {
      getPlaylist(state, id);
      state.playlists = state.playlists.filter((list) => list.id !== id);
      if (state.playback.playlistId === id) select(state, null);
      if (state.settings.defaultPlaylist === id)
        state.settings.defaultPlaylist = null;
    });
    await engine.sync();
    return ok.parse({ ok: true });
  });
}
