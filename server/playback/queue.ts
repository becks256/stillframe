import type { Action, Catalog, Playlist } from "../../shared/schema.js";
import { findMedia } from "../media.js";
import { Problem } from "../store.js";

export function getPlaylist(state: Catalog, id: string) {
  const list = state.playlists.find((list) => list.id === id);
  if (!list) throw new Problem(404, "Playlist no longer exists.");
  return list;
}

export function playList(state: Catalog, list: Playlist) {
  if (!list.items.length)
    throw new Problem(400, "Add media to this playlist first.");
  const order = [...list.items];
  if (list.shuffle) {
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const value = order[i];
      order[i] = order[j];
      order[j] = value;
    }
    if (order.length > 1 && order[0] === state.playback.mediaId)
      order.push(order.shift()!);
  }
  state.playback = {
    mediaId: order[0],
    playlistId: list.id,
    order,
    paused: false,
  };
}

export function select(state: Catalog, mediaId: string | null) {
  state.playback = { mediaId, playlistId: null, order: [], paused: false };
}

export function step(state: Catalog, direction: 1 | -1, automatic = false) {
  const { playlistId, mediaId, order } = state.playback;
  const queue = playlistId ? order : state.media.map((item) => item.id);
  if (!queue.length) return select(state, null);
  const index = mediaId ? queue.indexOf(mediaId) : -1;
  if (automatic && playlistId && index === queue.length - 1) {
    const list = getPlaylist(state, playlistId);
    return list.repeat ? playList(state, list) : select(state, null);
  }
  const next =
    index < 0 ? 0 : (index + direction + queue.length) % queue.length;
  state.playback.mediaId = queue[next];
  state.playback.paused = false;
}

export function startDefault(state: Catalog) {
  const list = state.playlists.find(
    (p) => p.id === state.settings.defaultPlaylist,
  );
  if (list?.items.length) playList(state, list);
  else if (state.media.length) select(state, state.media[0].id);
}

export function control(state: Catalog, command: Action) {
  switch (command.action) {
    case "show":
      return select(state, findMedia(state, command.id).id);
    case "playlist":
      return playList(state, getPlaylist(state, command.id));
    case "play":
      if (!state.playback.mediaId) startDefault(state);
      state.playback.paused = false;
      return;
    case "pause":
      state.playback.paused = true;
      return;
    case "previous":
      return step(state, -1);
    case "next":
      return step(state, 1);
    case "stop":
      return select(state, null);
  }
}

export function deleteMedia(state: Catalog, id: string) {
  findMedia(state, id);
  state.media = state.media.filter((item) => item.id !== id);
  for (const list of state.playlists)
    list.items = list.items.filter((item) => item !== id);
  const playback = state.playback;
  const index = playback.order.indexOf(id);
  playback.order = playback.order.filter((item) => item !== id);
  if (playback.mediaId !== id) return;
  if (playback.order.length)
    playback.mediaId = playback.order[index % playback.order.length];
  else select(state, null);
}
