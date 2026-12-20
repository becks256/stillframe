import { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ListVideo,
  Pencil,
  Play,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import type {
  Media,
  Playlist,
  PlaylistInput,
  Snapshot,
} from "../../shared/schema";
import { thumb, type Control, type Mutate } from "./api";
import { Modal } from "./common";

type Props = { data: Snapshot; mutate: Mutate; play: Control };

function Editor({
  list,
  data,
  mutate,
  close,
}: Omit<Props, "play"> & { list?: Playlist; close: () => void }) {
  const [name, setName] = useState(list?.name ?? "");
  const [items, setItems] = useState(list?.items ?? []);
  const [shuffle, setShuffle] = useState(list?.shuffle ?? false);
  const [repeat, setRepeat] = useState(list?.repeat ?? true);
  const [duration, setDuration] = useState(list?.duration?.toString() ?? "");
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const byId = new Map(data.media.map((item) => [item.id, item]));
  const selected = new Set(items);
  function move(index: number, delta: number) {
    const next = [...items];
    next.splice(index + delta, 0, ...next.splice(index, 1));
    setItems(next);
  }
  async function save() {
    const body: PlaylistInput = {
      name,
      items,
      shuffle,
      repeat,
      duration: duration ? Number(duration) : null,
    };
    setBusy(true);
    const saved = list
      ? await mutate("playlists/" + list.id, "PUT", body)
      : await mutate("playlists", "POST", body);
    if (saved) close();
    setBusy(false);
  }
  if (deleting && list)
    return (
      <Modal title="Delete playlist?" close={close}>
        <p>
          Delete “{list.name}”? The original files will stay in your library.
        </p>
        <div className="actions row">
          <button onClick={() => setDeleting(false)}>Cancel</button>
          <button
            className="delete"
            onClick={async () => {
              if (await mutate("playlists/" + list.id, "DELETE")) close();
            }}
          >
            Delete
          </button>
        </div>
      </Modal>
    );
  return (
    <Modal title={list ? "Edit playlist" : "New playlist"} close={close} wide>
      <form
        className="editor"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label>
          Playlist name
          <input
            maxLength={120}
            name="name"
            required
            placeholder="Weekend memories"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <div className="row options">
          <label>
            Seconds per photo
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={86400}
              placeholder={"Default (" + data.settings.duration + ")"}
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
            />
          </label>
          <label className="row">
            <input
              type="checkbox"
              checked={shuffle}
              onChange={(e) => setShuffle(e.target.checked)}
            />{" "}
            Shuffle
          </label>
          <label className="row">
            <input
              type="checkbox"
              checked={repeat}
              onChange={(e) => setRepeat(e.target.checked)}
            />{" "}
            Repeat
          </label>
        </div>
        {!!items.length && (
          <div>
            <h3>Play order</h3>
            <ol>
              {items.map((id, i) => {
                const item = byId.get(id);
                return (
                  <li key={id} className="row">
                    {item && (
                      <img
                        alt=""
                        height="38"
                        width="46"
                        src={thumb(item)}
                        loading="lazy"
                      />
                    )}
                    <span>{item?.name ?? "Missing file"}</span>
                    <button
                      type="button"
                      className="icon"
                      aria-label={"Move up " + item?.name}
                      disabled={i === 0}
                      onClick={() => move(i, -1)}
                    >
                      <ArrowUp />
                    </button>
                    <button
                      type="button"
                      className="icon"
                      aria-label={"Move down " + item?.name}
                      disabled={i === items.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      <ArrowDown />
                    </button>
                    <button
                      type="button"
                      className="icon"
                      aria-label={"Remove " + item?.name}
                      onClick={() =>
                        setItems(items.filter((item) => item !== id))
                      }
                    >
                      <X />
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
        )}
        <div>
          <h3>Add from library</h3>
          {!data.media.length && (
            <p>Upload files in Library to add them here.</p>
          )}
          <div className="picker">
            {data.media.map((item) => (
              <button
                key={item.id}
                type="button"
                className="shot"
                aria-label={item.name}
                aria-pressed={selected.has(item.id)}
                title={item.name}
                onClick={() =>
                  setItems(
                    selected.has(item.id)
                      ? items.filter((id) => id !== item.id)
                      : [...items, item.id],
                  )
                }
              >
                <img alt="" loading="lazy" src={thumb(item)} />
                {selected.has(item.id) && (
                  <span className="badge">
                    <Check />
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
        <div className="actions row">
          {list && (
            <button
              type="button"
              className="icon danger"
              aria-label="Delete playlist"
              onClick={() => setDeleting(true)}
            >
              <Trash2 />
            </button>
          )}
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={busy || !name.trim()}>
            {list ? "Save changes" : "Create playlist"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function Cover({ item }: { item?: Media }) {
  return item ? (
    <img loading="lazy" src={thumb(item)} alt="" />
  ) : (
    <span className="tile">
      <ListVideo />
    </span>
  );
}

export function Playlists({ data, mutate, play }: Props) {
  const [editing, setEditing] = useState<Playlist | "new">();
  const byId = new Map(data.media.map((item) => [item.id, item]));
  return (
    <>
      <div className="title row spread">
        <h1>Playlists</h1>
        <button className="primary" onClick={() => setEditing("new")}>
          <Plus /> New playlist
        </button>
      </div>
      {!data.playlists.length && (
        <button className="empty" onClick={() => setEditing("new")}>
          <span className="tile">
            <ListVideo />
          </span>
          <strong>Create your first playlist</strong>
          <span>Group photos, GIFs and videos into a slideshow.</span>
        </button>
      )}
      {data.playlists.map((list) => (
        <section key={list.id} className="list-card row">
          <Cover item={byId.get(list.items[0])} />
          <div>
            <h3>{list.name}</h3>
            <small>
              {list.items.length} {list.items.length === 1 ? "item" : "items"} ·{" "}
              {list.shuffle ? "Shuffle" : "In order"}
              {list.repeat && " · Repeat"}
              {data.settings.defaultPlaylist === list.id && " · Default"}
            </small>
          </div>
          <button
            className="icon"
            aria-label={"Edit " + list.name}
            onClick={() => setEditing(list)}
          >
            <Pencil />
          </button>
          <button
            className="icon primary"
            disabled={!list.items.length}
            aria-label={"Play " + list.name}
            onClick={() => void play({ action: "playlist", id: list.id })}
          >
            <Play />
          </button>
        </section>
      ))}
      {editing && (
        <Editor
          list={editing === "new" ? undefined : editing}
          data={data}
          mutate={mutate}
          close={() => setEditing(undefined)}
        />
      )}
    </>
  );
}
