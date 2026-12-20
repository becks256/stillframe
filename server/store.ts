import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { catalog, id, type Catalog } from "../shared/schema.js";

export class Problem extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function initial(): Catalog {
  return {
    version: 1,
    media: [],
    playlists: [],
    settings: {
      frameName: "Living Room",
      defaultPlaylist: null,
      duration: 10,
      scale: "fit",
      orientation: 0,
      autoplay: true,
      schedule: { enabled: false, sleep: "22:00", wake: "07:00" },
    },
    playback: { mediaId: null, playlistId: null, order: [], paused: false },
  };
}

const savedCatalog = catalog.extend({ revision: id.optional() });
const position = z.strictObject({ revision: id, mediaId: id });

export async function read(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
}

export async function save(file: string, data: unknown) {
  const temp = file + ".tmp";
  const handle = await open(temp, "w", 0o600);
  try {
    await handle.writeFile(JSON.stringify(data));
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temp, file);
  if (process.platform === "linux") {
    const directory = await open(dirname(file), "r");
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  }
}

export class Store {
  private tail = Promise.resolve();
  private constructor(
    private dir: string,
    private state: Catalog,
    private revision: string,
  ) {}

  static async open(dir: string) {
    await mkdir(dir, { recursive: true, mode: 0o750 });
    const file = join(dir, "catalog.json");
    const existing = await read(file);
    const { revision, ...state } = savedCatalog.parse(
      existing === undefined ? initial() : existing,
    );
    const key = revision ?? randomUUID();
    if (!revision) await save(file, { ...state, revision: key });
    const cursor = position.safeParse(await read(join(dir, "position.json")));
    if (
      cursor.success &&
      cursor.data.revision === key &&
      state.playback.order.includes(cursor.data.mediaId)
    ) {
      state.playback.mediaId = cursor.data.mediaId;
    }
    return new Store(dir, state, key);
  }

  get current() {
    return this.state;
  }
  get version() {
    return this.revision + "-" + this.state.playback.mediaId;
  }

  // Each writer sees the last committed snapshot, even after a failed write.
  private enqueue<T>(work: () => Promise<T>) {
    const write = this.tail.then(work);
    this.tail = write.then(
      () => {},
      () => {},
    );
    return write;
  }

  update(change: (draft: Catalog) => void) {
    return this.enqueue(async () => {
      const next = structuredClone(this.state);
      change(next);
      catalog.parse(next);
      const revision = randomUUID();
      await save(join(this.dir, "catalog.json"), { ...next, revision });
      this.revision = revision;
      this.state = next;
      return next;
    });
  }

  // A full catalog commit invalidates all older cursors, including after a power loss.
  move(expected: Catalog, mediaId: string) {
    return this.enqueue(async () => {
      if (expected !== this.state) return false;
      if (mediaId !== expected.playback.mediaId) {
        await save(join(this.dir, "position.json"), {
          revision: this.revision,
          mediaId,
        });
        this.state = {
          ...expected,
          playback: { ...expected.playback, mediaId },
        };
      }
      return true;
    });
  }
}
