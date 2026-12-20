import { join } from "node:path";
import type { FastifyBaseLogger } from "fastify";
import type { Catalog, Scale } from "../../shared/schema.js";
import { filename, findMedia } from "../media.js";
import type { Store } from "../store.js";
import type { Overlay, PlaybackController } from "./controller.js";
import { startDefault, step } from "./queue.js";

// Only this class talks to the player. Timer and IPC callbacks use the same queue as HTTP changes.
export class Engine {
  online = false;
  error: string | null = null;
  private mode?: Scale;
  private rotation?: number;
  private card?: { image: string; overlay?: Overlay };
  private shown?: Overlay;
  private loaded?: string;
  private activeId?: string;
  private paused = false;
  private timer?: NodeJS.Timeout;
  private remaining = 0;
  private started = 0;
  private tail = Promise.resolve();
  private closed = false;

  constructor(
    private store: Store,
    private root: string,
    private player: PlaybackController,
    private log: FastifyBaseLogger,
  ) {}

  async start() {
    const { settings, playback, media } = this.store.current;
    if (!settings.autoplay && playback.mediaId && !playback.paused) {
      await this.store.update((state) => {
        state.playback.paused = true;
      });
    } else if (settings.autoplay && !playback.mediaId && media.length) {
      await this.store.update(startDefault);
    }
    this.player.start({
      connected: (online) => {
        if (this.online === online) return;
        this.online = online;
        this.loaded = undefined;
        this.mode = undefined;
        this.rotation = undefined;
        this.shown = undefined;
        this.cancelTimer();
        this.log.info({ online }, "Player connection changed");
        if (online) void this.sync(true);
      },
      ended: () => this.advance(),
    });
  }

  present(card?: { image: string; overlay?: Overlay }) {
    this.card = card;
    void this.sync(!card?.overlay || !this.store.current.playback.mediaId);
  }

  private cancelTimer() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
      this.remaining = Math.max(
        1,
        this.remaining - (performance.now() - this.started),
      );
    }
  }

  private advance() {
    const current = this.store.current;
    const { playlistId, mediaId, paused, order } = current.playback;
    if (
      !this.loaded ||
      this.closed ||
      !this.online ||
      paused ||
      !mediaId ||
      this.activeId !== mediaId
    )
      return;
    const list = current.playlists.find((p) => p.id === playlistId);
    if (!list) return;
    const next =
      order[order.indexOf(mediaId) + 1] ??
      (list.repeat && !list.shuffle ? order[0] : null);
    const move = next
      ? this.store.move(current, next)
      : this.store.update((state) => {
          if (this.store.current === current) step(state, 1, true);
        });
    void move
      .then((changed) => {
        if (changed) return this.sync(true);
        // A concurrent settings or library edit won the race. Recheck the active file.
        if (this.activeId === mediaId) this.advance();
      })
      .catch((error) => this.failed(error));
  }

  private failed(error: unknown) {
    this.cancelTimer();
    this.loaded = undefined;
    this.error = "Playback failed. Try another file or check the player logs.";
    this.log.error({ err: error }, "Playback failed");
  }

  sync(reload = false) {
    this.tail = this.tail
      .then(async () => {
        if (!this.online || this.closed) return;
        await this.apply(this.store.current, reload);
      })
      .catch((error) => this.failed(error));
    return this.tail;
  }

  private async apply(state: Catalog, reload: boolean) {
    const { mediaId, playlistId, paused } = state.playback;
    const overlay = mediaId ? this.card?.overlay : undefined;
    const fullScreen = this.card && !overlay;
    const scale = fullScreen ? "fit" : state.settings.scale;
    this.error = null;
    if (this.shown && !overlay) {
      await this.player.overlay();
      this.shown = undefined;
    }
    if (this.rotation !== state.settings.orientation) {
      await this.player.rotate(state.settings.orientation);
      this.rotation = state.settings.orientation;
    }
    if (this.mode !== scale) {
      await this.player.scale(scale);
      this.mode = scale;
    }
    if (this.card && fullScreen) {
      this.cancelTimer();
      this.activeId = undefined;
      if (reload || this.loaded !== this.card.image)
        await this.player.load(this.card.image, true, false);
      this.loaded = this.card.image;
      return;
    }
    if (!mediaId) {
      this.cancelTimer();
      this.loaded = undefined;
      await this.player.stop();
      return;
    }
    const item = findMedia(state, mediaId);
    const list = state.playlists.find((p) => p.id === playlistId);
    const duration = list?.duration ?? state.settings.duration;
    const video = item.kind === "video";
    const key = [item.id, playlistId, video ? 0 : duration].join("/");
    if (reload || this.loaded !== key) {
      this.cancelTimer();
      this.loaded = key;
      this.activeId = mediaId;
      this.remaining = !list
        ? 0
        : !video
          ? duration * 1000
          : !this.player.emitsVideoEnd
            ? (item.seconds || duration) * 1000
            : 0;
      await this.player.load(
        join(this.root, filename(item)),
        !list || !video,
        paused,
        item,
      );
    } else if (this.paused !== paused) {
      await this.player.pause(paused);
    }
    this.paused = paused;
    if (overlay && this.shown !== overlay) {
      await this.player.overlay(overlay);
      this.shown = overlay;
    }
    if (paused) this.cancelTimer();
    else if (!this.timer && this.remaining && this.online && !this.closed) {
      this.started = performance.now();
      this.timer = setTimeout(() => this.advance(), this.remaining);
    }
  }

  close() {
    this.closed = true;
    this.cancelTimer();
    this.player.close();
  }
}
