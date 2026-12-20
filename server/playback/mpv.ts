import { createConnection, type Socket } from "node:net";
import { createInterface } from "node:readline";
import type { Scale } from "../../shared/schema.js";
import type {
  MediaInfo,
  Overlay,
  PlaybackController,
  PlayerEvents,
} from "./controller.js";

type Reply = (error?: Error) => void;
type Command =
  | (string | boolean | number)[]
  | {
      name: "loadfile";
      url: string;
      flags: "replace";
      options: { vf: string; hwdec: "no" };
    };

// Resize before the GPU allocates a texture. Per-file options expire on the next load.
function loadFile(path: string, media?: MediaInfo): Command {
  const limit = 3840;
  if (media?.kind !== "photo" || Math.max(media.width, media.height) <= limit) {
    return ["loadfile", path, "replace"];
  }
  // Named arguments work on both sides of MPV's 0.38 loadfile argument change.
  const vf = `lavfi=[scale=${limit}:${limit}:force_original_aspect_ratio=decrease:force_divisible_by=2:threads=1]`;
  return {
    name: "loadfile",
    url: path,
    flags: "replace",
    options: { vf, hwdec: "no" },
  };
}

interface Message {
  request_id?: number;
  error?: string;
  event?: string;
  reason?: string;
  playlist_entry_id?: number;
}

export class MpvPlayer implements PlaybackController {
  readonly emitsVideoEnd = true;
  private events?: PlayerEvents;
  private socket?: Socket;
  private retry?: NodeJS.Timeout;
  private backoff = 250;
  private serial = 0;
  private pending = new Map<number, Reply>();
  private loading?: Reply;
  private entry?: number;

  constructor(private path: string) {}

  start(events: PlayerEvents) {
    this.events = events;
    this.connect();
  }

  private connect() {
    const socket = createConnection(this.path);
    this.socket = socket;
    socket.once("connect", () => {
      this.backoff = 250;
      this.events?.connected(true);
    });
    const lines = createInterface({ input: socket });
    lines.on("line", (line) => {
      try {
        this.receive(JSON.parse(line));
      } catch {
        socket.destroy();
      }
    });
    lines.on("error", () => socket.destroy());
    socket.on("error", () => socket.destroy());
    socket.once("close", () => {
      lines.close();
      this.entry = undefined;
      const error = new Error("MPV disconnected");
      for (const done of this.pending.values()) done(error);
      this.loading?.(error);
      if (!this.events) return;
      this.events.connected(false);
      this.retry = setTimeout(() => this.connect(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, 10000);
    });
  }

  private receive(message: Message) {
    if (message.request_id !== undefined) {
      const error =
        message.error === "success"
          ? undefined
          : new Error("MPV: " + message.error);
      this.pending.get(message.request_id)?.(error);
    }
    if (message.event === "start-file") this.entry = message.playlist_entry_id;
    if (message.event === "playback-restart" && this.entry !== undefined)
      this.loading?.();
    if (
      message.event !== "end-file" ||
      this.entry !== message.playlist_entry_id
    )
      return;
    if (this.loading)
      this.loading(new Error("MPV stopped before playback began"));
    else if (message.reason === "eof") this.events?.ended();
  }

  private command(command: Command) {
    const socket = this.socket;
    if (!socket || socket.destroyed || socket.connecting)
      return Promise.reject(new Error("MPV offline"));
    const id = ++this.serial;
    return new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => socket.destroy(), 5000);
      this.pending.set(id, (error) => {
        clearTimeout(timeout);
        this.pending.delete(id);
        if (error) reject(error);
        else resolve();
      });
      socket.write(JSON.stringify({ command, request_id: id }) + "\n");
    });
  }

  async load(path: string, loop: boolean, paused: boolean, media?: MediaInfo) {
    await this.command(["set_property", "loop-file", loop ? "inf" : "no"]);
    await this.pause(paused);
    this.entry = undefined;
    // MPV can still fail decoding after file-loaded. Wait for playback-restart.
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => this.socket?.destroy(), 20000);
      const done: Reply = (error) => {
        clearTimeout(timeout);
        this.loading = undefined;
        if (error) reject(error);
        else resolve();
      };
      this.loading = done;
      void this.command(loadFile(path, media)).catch(done);
    });
  }

  async pause(paused: boolean) {
    await this.command(["set_property", "pause", paused]);
  }

  async scale(mode: Scale) {
    await this.command(["set_property", "keepaspect", mode !== "stretch"]);
    await this.command(["set_property", "panscan", mode === "fill" ? 1 : 0]);
  }

  async rotate(degrees: number) {
    await this.command(["set_property", "video-rotate", degrees]);
  }

  async overlay(panel?: Overlay) {
    if (!panel) return this.command(["overlay-remove", 0]);
    const { path, width, height } = panel;
    await this.command([
      "overlay-add",
      0,
      28,
      28,
      path,
      0,
      "bgra",
      width,
      height,
      width * 4,
    ]);
  }

  async stop() {
    this.entry = undefined;
    await this.command(["stop"]);
  }

  close() {
    this.events = undefined;
    clearTimeout(this.retry);
    this.socket?.destroy();
  }
}
