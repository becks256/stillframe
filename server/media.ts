import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import {
  mkdir,
  open,
  readdir,
  rename,
  rm,
  stat,
  statfs,
} from "node:fs/promises";
import { extname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { media, name, type Catalog, type Media } from "../shared/schema.js";
import type { Config } from "./config.js";
import { Problem, type Store } from "./store.js";

const run = promisify(execFile);
const formats = {
  jpg: { kind: "photo", mime: "image/jpeg", demuxer: "jpeg_pipe" },
  png: { kind: "photo", mime: "image/png", demuxer: "png_pipe" },
  webp: { kind: "photo", mime: "image/webp", demuxer: "webp_pipe" },
  gif: { kind: "gif", mime: "image/gif", demuxer: "gif" },
  mp4: { kind: "video", mime: "video/mp4", demuxer: "mov" },
  webm: { kind: "video", mime: "video/webm", demuxer: "matroska" },
} as const;

export function filename(item: Media) {
  return item.id + "." + item.ext;
}

export function findMedia(state: Catalog, id: string) {
  const item = state.media.find((m) => m.id === id);
  if (!item) throw new Problem(404, "Media no longer exists.");
  return item;
}

function identify(filename: string, mime: string) {
  const clean = filename.split(/[\\/]/).pop()!.normalize("NFC");
  const suffix = extname(clean);
  const extension = suffix.slice(1).toLowerCase();
  const result = media.shape.ext.safeParse(
    extension === "jpeg" ? "jpg" : extension,
  );
  if (!result.success)
    throw new Problem(415, "Choose a JPEG, PNG, WebP, GIF, MP4 or WebM file.");
  const ext = result.data;
  if (mime !== "application/octet-stream" && mime !== formats[ext].mime) {
    throw new Problem(415, "File type and extension do not match.");
  }
  const title = clean
    .slice(0, -suffix.length)
    .replace(/[\x00-\x1f\x7f]/g, "")
    .slice(0, 120);
  return {
    ext,
    name: name.catch("Untitled").parse(title),
    kind: formats[ext].kind,
  };
}

async function checkHeader(path: string, ext: Media["ext"]) {
  const file = await open(path, "r");
  try {
    const bytes = Buffer.alloc(256);
    await file.read(bytes, 0, bytes.length, 0);
    const header = bytes.toString("latin1");
    const valid = {
      jpg: header.startsWith("\xff\xd8\xff"),
      png: header.startsWith("\x89PNG\r\n\x1a\n"),
      webp: header.startsWith("RIFF") && header.startsWith("WEBP", 8),
      gif: /^GIF8[79]a/.test(header),
      mp4:
        header.startsWith("ftyp", 4) &&
        !/^(qt {2}|heic|avif|mif1)/.test(header.slice(8)),
      webm: header.startsWith("\x1aE\xdf\xa3") && header.includes("webm"),
    };
    if (!valid[ext])
      throw new Problem(415, "File contents do not match the extension.");
  } finally {
    await file.close();
  }
}

const probe = z.object({
  streams: z
    .array(z.object({ width: z.int().positive(), height: z.int().positive() }))
    .nonempty(),
  format: z.object({ duration: z.coerce.number().nonnegative().optional() }),
});

async function inspect(path: string, ext: Media["ext"], preview: string) {
  await checkHeader(path, ext);
  const input = [
    "-v",
    "error",
    "-protocol_whitelist",
    "file",
    "-threads",
    "1",
    "-max_pixels",
    "64000000",
    "-f",
    formats[ext].demuxer,
    "-i",
    path,
  ];
  const limits = { timeout: 30000, maxBuffer: 65536, windowsHide: true };
  try {
    const { stdout } = await run(
      "ffprobe",
      [
        ...input,
        "-select_streams",
        "V:0",
        "-show_entries",
        "stream=width,height:format=duration",
        "-of",
        "json",
      ],
      limits,
    );
    const { streams, format } = probe.parse(JSON.parse(stdout));
    const { width, height } = streams[0];
    if (width * height > 64_000_000)
      throw new Problem(413, "Resolution exceeds 64 megapixels.");
    // Extract one still only. MPV always opens the original.
    await run(
      "ffmpeg",
      [
        "-nostdin",
        "-filter_threads",
        "1",
        ...input,
        "-map",
        "0:V:0",
        "-frames:v",
        "1",
        "-an",
        "-vf",
        "scale=min(960\\,iw):min(960\\,ih):force_original_aspect_ratio=decrease",
        "-threads",
        "1",
        "-q:v",
        "4",
        preview,
      ],
      limits,
    );
    await stat(preview);
    return {
      width,
      height,
      seconds: formats[ext].kind === "photo" ? null : (format.duration ?? null),
    };
  } catch (error) {
    if (error instanceof Problem) throw error;
    if (
      (error as NodeJS.ErrnoException).code === "ENOENT" &&
      "cmd" in (error as Error)
    ) {
      throw new Problem(503, "Install FFmpeg and ffprobe to import files.");
    }
    throw new Problem(
      415,
      "Cannot decode this file. Check its format and dimensions.",
    );
  }
}

export async function storage(path: string) {
  const stats = await statfs(path);
  return {
    free: stats.bavail * stats.bsize,
    total: stats.blocks * stats.bsize,
  };
}

export class Library {
  readonly root: string;
  readonly previews: string;
  private busy = false;

  constructor(
    private config: Config,
    private store: Store,
  ) {
    this.root = join(config.data, "media");
    this.previews = join(config.data, "previews");
  }

  async init() {
    for (const dir of [this.root, this.previews]) {
      await mkdir(dir, { recursive: true, mode: 0o750 });
      for (const file of await readdir(dir)) {
        if (/^[a-f0-9-]{36}\.part$/.test(file)) await rm(join(dir, file));
      }
    }
  }

  async upload(request: FastifyRequest) {
    if (!request.isMultipart())
      throw new Problem(415, "Expected a multipart file upload.");
    if (this.busy)
      throw new Problem(429, "Another upload is running. Try again shortly.");
    this.busy = true;
    const items: Media[] = [];
    const staged: string[] = [];
    try {
      const { free } = await storage(this.root);
      const used = this.store.current.media.reduce(
        (sum, item) => sum + item.bytes,
        0,
      );
      const reserveMiB = this.config.network === "nm" ? 512 : 64;
      const available = Math.min(
        free - reserveMiB * 1024 ** 2,
        (this.config.quota ?? Infinity) - used,
      );
      if (available <= 0)
        throw new Problem(507, "Free some space before uploading.");
      let remaining = available;
      for await (const part of request.parts()) {
        if (part.type !== "file")
          throw new Problem(400, "Expected files only.");
        const id = randomUUID();
        const temp = join(this.root, id + ".part");
        const preview = join(this.previews, id + ".jpg");
        staged.push(temp, preview);
        try {
          const details = identify(part.filename, part.mimetype);
          part.file.on("data", (chunk: Buffer) => {
            remaining -= chunk.length;
            if (remaining < 0)
              part.file.destroy(new Problem(507, "Insufficient disk space."));
          });
          await pipeline(
            part.file,
            createWriteStream(temp, { flags: "wx", mode: 0o640, flush: true }),
          );
          const { size } = await stat(temp);
          if (part.file.truncated || size > this.config.maxBytes)
            throw new Problem(413, "File is too large.");
          const metadata = await inspect(temp, details.ext, preview);
          const item = media.parse({
            id,
            ...details,
            ...metadata,
            bytes: size,
            added: new Date().toISOString(),
          });
          const final = join(this.root, filename(item));
          await rename(temp, final);
          staged.push(final);
          items.push(item);
        } finally {
          part.file.resume();
        }
      }
      if (!items.length) throw new Problem(400, "Choose at least one file.");
      await this.store.update((state) => {
        if (state.settings.autoplay && !state.media.length)
          state.playback.mediaId = items[0].id;
        state.media.unshift(...items);
      });
      return items;
    } catch (error) {
      await Promise.all(staged.map((path) => rm(path, { force: true })));
      throw error;
    } finally {
      this.busy = false;
    }
  }

  async remove(item: Media) {
    await rm(join(this.root, filename(item)), { force: true });
    await rm(join(this.previews, item.id + ".jpg"), { force: true });
  }

  // Restored originals have no cached thumbnails. Generate only what a phone requests.
  private generating = new Map<string, Promise<void>>();
  private previewQueue = Promise.resolve();

  async ensurePreview(item: Media) {
    const file = join(this.previews, item.id + ".jpg");
    if (await stat(file).catch(() => null)) return;
    const pending = this.generating.get(item.id);
    if (pending) return pending;
    const task = this.previewQueue.then(async () => {
      const temp = join(this.previews, item.id + ".part.jpg");
      try {
        await rm(temp, { force: true });
        await inspect(join(this.root, filename(item)), item.ext, temp);
        if (this.store.current.media.some((m) => m.id === item.id))
          await rename(temp, file);
      } finally {
        this.generating.delete(item.id);
        await rm(temp, { force: true });
      }
    });
    this.generating.set(item.id, task);
    this.previewQueue = task.catch(() => {});
    return task;
  }
}
