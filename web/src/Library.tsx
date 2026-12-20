import { useRef, useState } from "react";
import {
  ArrowDownWideNarrow,
  Check,
  ChevronDown,
  Ellipsis,
  Expand,
  ImagePlus,
  Images,
  Maximize,
  Monitor,
  Pause,
  Pencil,
  Play,
  Search,
  SkipBack,
  SkipForward,
  Square,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { Media, Snapshot } from "../../shared/schema";
import { bytes, duration, thumb, url, type Control, type Mutate } from "./api";
import { Modal } from "./common";
import lake from "./lake.webp";

type Props = {
  data: Snapshot;
  mutate: Mutate;
  control: Control;
  upload: (files: File[]) => void;
};

export const photo = async () => {
  const response = await fetch(lake);
  if (!response.ok) throw new Error("Could not open the sample photo.");
  return new File([await response.blob()], "Lake Minnewanka.webp", {
    type: "image/webp",
  });
};

function NowPlaying({
  data,
  control,
  mutate,
  sample,
  preview,
}: Pick<Props, "data" | "control" | "mutate"> & {
  sample: () => void;
  preview: (item: Media) => void;
}) {
  const { media, playback, playlists, settings, device } = data;
  const current = media.find((item) => item.id === playback.mediaId);
  const playlist = playlists.find((list) => list.id === playback.playlistId);
  const playing = !!current && !playback.paused;
  const label = !device.online
    ? "Reconnecting"
    : device.error
      ? "Playback error"
      : !current
        ? "Frame idle"
        : playing
          ? "Now showing"
          : "Paused";
  return (
    <section className="player" aria-label="Playback">
      {current ? (
        <button
          className={"screen " + settings.scale}
          onClick={() => preview(current)}
          aria-label={"Preview " + current.name}
        >
          <img src={thumb(current)} alt={current.name} />
          <span className="zoom">
            <Expand />
          </span>
        </button>
      ) : (
        <div className="screen">
          <img src={lake} alt="Lake Minnewanka sample" />
        </div>
      )}
      <div className="player-info">
        <div className="row spread">
          <span className="eyebrow row">
            <span
              className={
                "light " + (!device.online || device.error ? "warn" : "")
              }
            />
            {label}
          </span>
          {current && (
            <label className="scale row">
              <Maximize />
              {settings.scale}
              <ChevronDown />
              <select
                aria-label="Image scaling"
                value={settings.scale}
                onChange={(event) =>
                  void mutate("settings", "PUT", {
                    ...settings,
                    scale: event.target.value,
                  })
                }
              >
                {["fit", "fill", "stretch"].map((mode) => (
                  <option key={mode}>{mode}</option>
                ))}
              </select>
            </label>
          )}
        </div>
        <div>
          <h1>
            {current?.name ??
              (media.length ? "Ready to play" : "Your frame is ready")}
          </h1>
          <p>
            {playlist
              ? playlist.name +
                " · " +
                (playback.order.indexOf(current!.id) + 1) +
                " of " +
                playback.order.length
              : current
                ? current.ext.toUpperCase() +
                  "  ·  " +
                  current.width +
                  " × " +
                  current.height +
                  "  ·  Single loop"
                : media.length
                  ? "Choose an item below or resume playback."
                  : "Upload your favorites or start with this sample photo."}
          </p>
        </div>
        {media.length ? (
          <div className="row transport">
            <button
              className="icon"
              aria-label="Previous"
              onClick={() => void control({ action: "previous" })}
            >
              <SkipBack />
            </button>
            <button
              className="icon play"
              aria-label={playing ? "Pause" : "Play"}
              onClick={() =>
                void control({ action: playing ? "pause" : "play" })
              }
            >
              {playing ? <Pause /> : <Play />}
            </button>
            <button
              className="icon"
              aria-label="Next"
              onClick={() => void control({ action: "next" })}
            >
              <SkipForward />
            </button>
            {current && (
              <button
                className="icon stop"
                aria-label="Stop playback"
                onClick={() => void control({ action: "stop" })}
              >
                <Square />
              </button>
            )}
          </div>
        ) : (
          <button className="sample" onClick={sample}>
            <ImagePlus /> Use sample photo
          </button>
        )}
      </div>
    </section>
  );
}

function MediaDialog({
  item,
  close,
  mutate,
  control,
}: Pick<Props, "mutate" | "control"> & {
  item: Media;
  close: () => void;
}) {
  const [mode, setMode] = useState<"preview" | "rename" | "delete">("preview");
  const [name, setName] = useState(item.name);
  const path = "media/" + item.id;
  const [busy, setBusy] = useState(false);
  async function submit(action: Promise<boolean>) {
    setBusy(true);
    if (await action) close();
    setBusy(false);
  }
  return (
    <Modal
      title={
        mode === "preview"
          ? item.name
          : mode === "delete"
            ? "Delete media?"
            : "Rename media"
      }
      close={close}
      wide={mode === "preview"}
    >
      {mode === "preview" ? (
        <>
          {item.kind === "video" ? (
            <video
              className="original"
              src={url(item)}
              controls
              playsInline
              preload="metadata"
              poster={thumb(item)}
            />
          ) : (
            <img className="original" src={url(item)} alt={item.name} />
          )}
          <p>
            {item.ext.toUpperCase()} · {item.width} × {item.height} ·{" "}
            {bytes(item.bytes)}
          </p>
          <div className="actions row">
            <button
              aria-label="Delete"
              className="icon danger"
              onClick={() => setMode("delete")}
            >
              <Trash2 />
            </button>
            <button
              aria-label="Rename"
              className="icon"
              onClick={() => setMode("rename")}
            >
              <Pencil />
            </button>
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                void submit(control({ action: "show", id: item.id }))
              }
            >
              <Monitor /> Show on frame
            </button>
          </div>
        </>
      ) : mode === "rename" ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit(mutate(path, "PATCH", { name }));
          }}
        >
          <label>
            Name
            <input
              required
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <div className="actions row">
            <button type="button" onClick={() => setMode("preview")}>
              Cancel
            </button>
            <button className="primary" disabled={!name.trim() || busy}>
              Save name
            </button>
          </div>
        </form>
      ) : (
        <>
          <p>
            “{item.name}” will be permanently removed from the frame and all
            playlists.
          </p>
          <div className="actions row">
            <button onClick={() => setMode("preview")}>Cancel</button>
            <button
              className="delete"
              disabled={busy}
              onClick={() => void submit(mutate(path, "DELETE"))}
            >
              Delete
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

const filters = {
  all: "All media",
  photo: "Photos",
  video: "Videos",
  gif: "GIFs",
};

export function Library({ data, control, mutate, upload }: Props) {
  const [selected, setSelected] = useState<Media>();
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [searching, setSearching] = useState(false);
  const [sort, setSort] = useState("Newest first");
  const [dragging, setDragging] = useState(false);
  const [limit, setLimit] = useState(48);
  const picker = useRef<HTMLInputElement>(null);
  const items = data.media.filter(
    (item) =>
      (filter === "all" || item.kind === filter) &&
      item.name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  if (sort === "Name") items.sort((a, b) => a.name.localeCompare(b.name));
  if (sort === "Oldest first") items.reverse();
  return (
    <div
      className={dragging ? "dragging" : ""}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node))
          setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        upload(Array.from(event.dataTransfer.files));
      }}
    >
      <NowPlaying
        data={data}
        control={control}
        mutate={mutate}
        preview={setSelected}
        sample={() => void photo().then((file) => upload([file]))}
      />
      <div className="row spread title">
        <h2>
          Library <span className="count">{data.media.length}</span>
        </h2>
        <button className="primary" onClick={() => picker.current?.click()}>
          <Upload /> Upload
        </button>
        <input
          hidden
          multiple
          ref={picker}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm"
          onChange={(e) => {
            upload(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
      </div>
      {data.media.length > 0 && (
        <div className="row spread tools">
          <div className="row filters">
            {Object.entries(filters).map(([value, label]) => (
              <button
                key={value}
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="row">
            <button
              className="icon"
              aria-label="Search"
              aria-pressed={searching}
              onClick={() => {
                setSearching(!searching);
                setSearch("");
              }}
            >
              <Search />
            </button>
            <label className="sort row">
              <ArrowDownWideNarrow />
              <span>{sort}</span>
              <select
                aria-label="Sort library"
                value={sort}
                onChange={(e) => setSort(e.target.value)}
              >
                <option>Newest first</option>
                <option>Oldest first</option>
                <option>Name</option>
              </select>
            </label>
          </div>
        </div>
      )}
      {searching && (
        <div className="row search">
          <input
            aria-label="Search by name"
            autoFocus
            placeholder="Search by name"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button
            className="icon"
            aria-label="Close search"
            onClick={() => {
              setSearch("");
              setSearching(false);
            }}
          >
            <X />
          </button>
        </div>
      )}
      {!data.media.length ? (
        <button className="empty" onClick={() => picker.current?.click()}>
          <span className="tile">
            <Images />
          </span>
          <strong>Choose files or drop them here</strong>
          <span>
            JPEG, PNG, WebP, GIF, MP4 and WebM · Up to{" "}
            {bytes(data.device.maxBytes)} each
          </span>
        </button>
      ) : !items.length ? (
        <div className="empty">
          <Search />
          <strong>No matching media</strong>
          <button
            onClick={() => {
              setFilter("all");
              setSearch("");
            }}
          >
            Clear filters
          </button>
        </div>
      ) : (
        <>
          <div className="gallery">
            {items.slice(0, limit).map((item) => {
              const active = item.id === data.playback.mediaId;
              return (
                <article key={item.id} className={active ? "active" : ""}>
                  <button
                    className="shot"
                    aria-label={"Show " + item.name + " on frame"}
                    onClick={() =>
                      void control({ action: "show", id: item.id })
                    }
                  >
                    <img loading="lazy" src={thumb(item)} alt="" />
                    {active && (
                      <span className="badge">
                        <Check /> Selected
                      </span>
                    )}
                    {item.kind !== "photo" && (
                      <span className="format">
                        {item.kind === "gif" ? (
                          "GIF"
                        ) : (
                          <>
                            <Play />{" "}
                            {item.seconds ? duration(item.seconds) : "Video"}
                          </>
                        )}
                      </span>
                    )}
                  </button>
                  <button
                    className="caption row spread"
                    onClick={() => setSelected(item)}
                    aria-label={"Manage " + item.name}
                  >
                    <span>{item.name}</span>
                    <Ellipsis />
                  </button>
                </article>
              );
            })}
          </div>
          {items.length > limit && (
            <button className="more" onClick={() => setLimit(limit + 48)}>
              Show more
            </button>
          )}
        </>
      )}
      {selected && (
        <MediaDialog
          item={selected}
          close={() => setSelected(undefined)}
          control={control}
          mutate={mutate}
        />
      )}
    </div>
  );
}
