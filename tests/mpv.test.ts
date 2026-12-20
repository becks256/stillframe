import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createConnection, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { MpvPlayer } from "../server/playback/mpv.js";

test(
  "MPV correlates fragmented replies, ignores replaced files and reconnects",
  { timeout: 5000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "frame-"));
    const path =
      process.platform === "win32"
        ? "\\\\.\\pipe\\frame-" + process.pid
        : join(dir, "test.sock");
    const server = createServer();
    const player = new MpvPlayer(path);
    let client: Socket;
    const commands: unknown[] = [];
    server.on("connection", (socket) => {
      client = socket;
      createInterface({ input: socket }).on("line", (line) => {
        const { command, request_id } = JSON.parse(line);
        commands.push(command);
        socket.write('{"error":"succ');
        socket.write('ess","request_id":' + request_id + "}\n");
        if (command[0] === "loadfile" || command.name === "loadfile") {
          socket.write(
            '{"event":"start-file","playlist_entry_id":5}\n{"event":"file-loaded"}\n',
          );
          if (command[1] === "/tmp/bad.jpg") {
            socket.write(
              '{"event":"end-file","playlist_entry_id":5,"reason":"error"}\n',
            );
          } else {
            socket.write('{"event":"playback-restart"}\n');
          }
        }
      });
    });
    server.listen(path);
    await once(server, "listening");
    t.after(async () => {
      player.close();
      client.destroy();
      server.close();
      await rm(dir, { recursive: true, force: true });
    });
    let ended = 0;
    const connected = Promise.withResolvers<void>();
    const reconnected = Promise.withResolvers<void>();
    let offline = false;
    player.start({
      connected(online) {
        if (!online) offline = true;
        else if (offline) reconnected.resolve();
        else connected.resolve();
      },
      ended() {
        ended++;
      },
    });
    await connected.promise;
    await assert.rejects(
      player.load("/tmp/bad.jpg", true, false),
      /stopped before playback/,
    );
    for (const [width, height] of [
      [3648, 4591],
      [5472, 3648],
    ]) {
      await player.load("/tmp/large.jpg", true, false, {
        kind: "photo",
        width,
        height,
      });
      assert.deepEqual(commands.at(-1), {
        name: "loadfile",
        url: "/tmp/large.jpg",
        flags: "replace",
        options: {
          hwdec: "no",
          vf: "lavfi=[scale=3840:3840:force_original_aspect_ratio=decrease:force_divisible_by=2:threads=1]",
        },
      });
    }
    await player.load("/tmp/video.mp4", true, false, {
      kind: "video",
      width: 4096,
      height: 2160,
    });
    assert.deepEqual(commands.at(-1), [
      "loadfile",
      "/tmp/video.mp4",
      "replace",
    ]);
    await player.load("/tmp/photo.jpg", true, false, {
      kind: "photo",
      width: 3840,
      height: 2160,
    });
    assert.deepEqual(commands.at(-1), [
      "loadfile",
      "/tmp/photo.jpg",
      "replace",
    ]);
    client!.write(
      '{"event":"end-file","playlist_entry_id":3,"reason":"eof"}\n',
    );
    client!.write(
      '{"event":"end-file","playlist_entry_id":5,"reason":"eof"}\n',
    );
    await player.scale("fill");
    assert.equal(ended, 1);
    assert.deepEqual(commands.at(-1), ["set_property", "panscan", 1]);
    client!.destroy();
    await reconnected.promise;
    await player.pause(true);
    assert.deepEqual(commands.at(-1), ["set_property", "pause", true]);
  },
);

async function request(path: string, command: string[]) {
  const socket = createConnection(path);
  const lines = createInterface({ input: socket });
  try {
    socket.write(JSON.stringify({ command, request_id: 1 }) + "\n");
    for await (const line of lines) {
      const reply = JSON.parse(line);
      if (reply.request_id !== 1) continue;
      assert.equal(reply.error, "success");
      return reply.data;
    }
    assert.fail("MPV disconnected during " + command[0]);
  } finally {
    lines.close();
    socket.destroy();
  }
}

async function outputSize(socket: string) {
  const { w, h } = await request(socket, ["get_property", "video-out-params"]);
  return [w, h];
}

async function checkPattern(socket: string, path: string) {
  // A configured video output can still be entirely black. Sample the rendered test chart.
  await request(socket, ["screenshot-to-file", path, "window"]);
  const pixels = execFileSync("ffmpeg", [
    "-v",
    "error",
    "-i",
    path,
    "-vf",
    "scale=32:32",
    "-frames:v",
    "1",
    "-threads",
    "1",
    "-pix_fmt",
    "gray",
    "-f",
    "rawvideo",
    "-",
  ]);
  assert.ok(
    Math.max(...pixels) - Math.min(...pixels) > 80,
    "Missing test pattern in MPV output",
  );
}

test(
  "real MPV scales portrait JPEGs before output and switches back to unfiltered video",
  { skip: !process.env.TEST_MPV, timeout: 30000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "frame-"));
    const socket = join(dir, "test.sock");
    for (const ext of ["png", "mp4"]) {
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-filter_threads",
        "1",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=128x96:duration=0.5",
        "-threads",
        "1",
        "-frames:v",
        ext === "png" ? "1" : "10",
        join(dir, "sample." + ext),
      ]);
    }
    const gpu = process.env.TEST_MPV_GPU === "1";
    const output = gpu
      ? ["--vo=gpu", "--gpu-context=x11egl", "--gpu-sw", "--fullscreen"]
      : ["--vo=null"];
    const unit = await readFile("deploy/stillframe-mpv.service", "utf8");
    const rendering =
      unit.match(
        /--(?:swapchain-depth|gpu-dumb-mode|image-display-duration)=\S+/g,
      ) ?? [];
    const mpv = spawn(process.env.TEST_MPV!, [
      "--no-config",
      ...output,
      ...rendering,
      "--no-audio",
      "--no-osc",
      "--osd-level=0",
      "--idle=yes",
      "--input-ipc-server=" + socket,
    ]);
    const player = new MpvPlayer(socket);
    t.after(async () => {
      player.close();
      if (mpv.exitCode === null) {
        mpv.kill();
        await once(mpv, "exit");
      }
      await rm(dir, { recursive: true, force: true });
    });
    const connected = Promise.withResolvers<void>();
    const eof = Promise.withResolvers<void>();
    player.start({
      connected: (online) => {
        if (online) connected.resolve();
      },
      ended: eof.resolve,
    });
    await connected.promise;
    await player.load(join(dir, "sample.png"), true, false);
    const panel = join(dir, "overlay.bgra");
    await writeFile(panel, Buffer.alloc(16 * 16 * 4));
    await player.rotate(90);
    await player.overlay({ path: panel, width: 16, height: 16 });
    await player.overlay();
    await player.rotate(0);
    await player.scale("stretch");
    await player.scale("fit");
    await player.load(join(dir, "sample.mp4"), true, false);
    for (const height of [4591, 5472]) {
      const path = join(dir, height + ".jpg");
      execFileSync("ffmpeg", [
        "-v",
        "error",
        "-filter_threads",
        "1",
        "-f",
        "lavfi",
        "-i",
        "testsrc=size=3648x" + height,
        "-frames:v",
        "1",
        "-threads",
        "1",
        "-pix_fmt",
        "yuvj420p",
        path,
      ]);
      await player.load(path, true, false, {
        kind: "photo",
        width: 3648,
        height,
      });
      const [w, h] = await outputSize(socket);
      assert.equal(h, 3840);
      assert.ok(Math.abs(w - (3648 * h) / height) < 2);
      if (gpu)
        await checkPattern(socket, join(dir, "display-" + height + ".png"));
    }
    await player.load(join(dir, "sample.mp4"), false, true);
    assert.deepEqual(await outputSize(socket), [128, 96]);
    await player.pause(false);
    await eof.promise;
    await player.stop();
  },
);
