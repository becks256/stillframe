import type { Media, Scale } from "../../shared/schema.js";

export type Overlay = { path: string; width: number; height: number };
export type MediaInfo = Pick<Media, "kind" | "width" | "height">;

export interface PlayerEvents {
  connected(online: boolean): void;
  ended(): void;
}

export interface PlaybackController {
  readonly emitsVideoEnd: boolean;
  start(events: PlayerEvents): void;
  load(
    path: string,
    loop: boolean,
    paused: boolean,
    media?: MediaInfo,
  ): Promise<void>;
  pause(paused: boolean): Promise<void>;
  scale(mode: Scale): Promise<void>;
  rotate(degrees: number): Promise<void>;
  overlay(panel?: Overlay): Promise<void>;
  stop(): Promise<void>;
  close(): void;
}

export class MockPlayer implements PlaybackController {
  readonly emitsVideoEnd = false;
  path: string | null = null;
  paused = false;
  mode: Scale = "fit";
  loop = false;
  rotation = 0;
  panel?: Overlay;
  start(events: PlayerEvents) {
    events.connected(true);
  }
  async load(path: string, loop: boolean, paused: boolean) {
    this.path = path;
    this.loop = loop;
    this.paused = paused;
  }
  async pause(paused: boolean) {
    this.paused = paused;
  }
  async scale(mode: Scale) {
    this.mode = mode;
  }
  async rotate(degrees: number) {
    this.rotation = degrees;
  }
  async overlay(panel?: Overlay) {
    this.panel = panel;
  }
  async stop() {
    this.path = null;
  }
  close() {}
}
