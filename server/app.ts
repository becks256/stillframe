import { existsSync } from "node:fs";
import { resolve, sep } from "node:path";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import serveStatic from "@fastify/static";
import { z } from "zod";
import {
  action,
  failure,
  id,
  media,
  ok,
  rename,
  settings,
  snapshot,
  uploads,
} from "../shared/schema.js";
import { localAddress, protect } from "./auth.js";
import { FactoryRestore } from "./factory.js";
import type { Config } from "./config.js";
import { cecDisplay, DisplaySchedule } from "./display.js";
import { filename, findMedia, Library, storage } from "./media.js";
import { gateway, MockNetwork } from "./network/adapter.js";
import { NetworkManager } from "./network/manager.js";
import { Provisioning } from "./network/provisioning.js";
import { Cards } from "./playback/cards.js";
import { MockPlayer } from "./playback/controller.js";
import { Engine } from "./playback/engine.js";
import { MpvPlayer } from "./playback/mpv.js";
import { control, deleteMedia, getPlaylist } from "./playback/queue.js";
import { registerPlaylists } from "./playlists.js";
import { Problem, Store } from "./store.js";

const params = z.object({ id });

export async function createApp(
  config: Config,
  logger = true,
  restore = new FactoryRestore(
    config.network === "nm" ? "/run" : resolve(config.data, "mock-run"),
  ),
) {
  const app = Fastify({
    logger,
    bodyLimit: 256 * 1024,
    requestTimeout: 3600_000,
    logController: new Fastify.LogController({ disableRequestLogging: true }),
  });
  const store = await Store.open(config.data);
  const library = new Library(config, store);
  await library.init();
  const player =
    config.PLAYER === "mock"
      ? new MockPlayer()
      : new MpvPlayer(config.MPV_SOCKET);
  const engine = new Engine(store, library.root, player, app.log);
  const cards =
    config.network === "nm"
      ? new Cards(engine, "/run/stillframe-screen")
      : null;
  const network =
    config.network === "nm" ? new NetworkManager() : new MockNetwork();
  const setup = new Provisioning(config, store, network, (card) => {
    cards?.show(
      card,
      store.current.settings.orientation,
      store.current.media.length === 0,
    );
  });
  await setup.start();
  await engine.start();
  const display = await cecDisplay(config.CEC_DEVICE);
  const schedule = new DisplaySchedule(
    display,
    () => {
      const schedule = store.current.settings.schedule;
      return cards?.visible ? { ...schedule, enabled: false } : schedule;
    },
    app.log,
  );
  schedule.start();
  app.addHook("onClose", async () => schedule.close());
  app.addHook("onClose", async () => engine.close());
  app.addHook("onClose", async () => {
    setup.close();
    cards?.close();
  });
  app.addHook("onRequest", async (request, reply) => {
    if (!localAddress(request.ip))
      throw new Problem(403, "Local networks only.");
    reply
      .header("X-Content-Type-Options", "nosniff")
      .header("Referrer-Policy", "no-referrer")
      .header("Cross-Origin-Resource-Policy", "same-origin")
      .header(
        "Content-Security-Policy",
        "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; img-src 'self' data:",
      )
      .header("Cache-Control", "no-store");
    if (
      config.network === "nm" &&
      !setup.management &&
      request.socket.localAddress === gateway &&
      request.method === "GET" &&
      (request.headers.host !== gateway + ":" + config.PORT ||
        !/^\/(?:$|\?|api\/|assets\/|frame\.svg|icon-|manifest\.webmanifest|sw\.js)/.test(
          request.url,
        ))
    ) {
      return reply.redirect("http://" + gateway + ":" + config.PORT + "/");
    }
  });
  app.setErrorHandler(
    (error: Error & { statusCode?: number; code?: string }, request, reply) => {
      let status = error.statusCode ?? 500;
      let message = "Unable to complete the request.";
      if (error instanceof Problem) {
        status = error.status;
        message = error.message;
      } else if (error instanceof z.ZodError) {
        status = 400;
        message =
          "Invalid " + (error.issues[0].path.join(".") || "request") + ".";
      } else if (error.code === "ENOSPC") {
        status = 507;
        message = "Insufficient disk space.";
      } else if (status === 413) {
        message = "Upload or request limit exceeded.";
      } else if (status < 500) {
        message = "Invalid request.";
      }
      if (status >= 500)
        request.log.error(
          { status, route: request.routeOptions.url },
          "Request failed",
        );
      reply.code(status).send(failure.parse({ error: message }));
    },
  );
  await app.register(cookie);
  const web = resolve("dist/web");
  const built = existsSync(resolve(web, "index.html"));
  await app.register(serveStatic, {
    root: built ? web : library.root,
    serve: built,
    wildcard: false,
    setHeaders(res, path) {
      if (path.startsWith(resolve(web, "assets") + sep))
        res.header("Cache-Control", "public, max-age=31536000, immutable");
    },
  });
  await app.register(
    async (api) => {
      protect(api, config, setup, restore);
      registerPlaylists(api, store, engine);
      api.put("/settings", async (request) => {
        const next = settings.parse(request.body);
        await store.update((state) => {
          if (next.defaultPlaylist) getPlaylist(state, next.defaultPlaylist);
          state.settings = next;
        });
        await engine.sync();
        void schedule.update();
        return next;
      });
      await api.register(multipart, {
        limits: {
          fileSize: config.maxBytes + 1,
          files: config.MAX_FILES,
          fields: 0,
          parts: config.MAX_FILES + 1,
        },
        throwFileSizeLimit: false,
      });
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      api.get("/state", async (request, reply) => {
        const disk = await storage(config.data);
        const tag =
          '"' +
          [
            store.version,
            disk.free,
            engine.online,
            !!engine.error,
            !!schedule.error,
            setup.addresses?.ipUrl,
          ].join("-") +
          '"';
        reply.header("Cache-Control", "private, no-cache").header("ETag", tag);
        if (request.headers["if-none-match"] === tag)
          return reply.code(304).send();
        return snapshot.parse({
          ...store.current,
          device: {
            ...disk,
            player: config.PLAYER,
            error: engine.error,
            online: engine.online,
            maxBytes: config.maxBytes,
            maxFiles: config.MAX_FILES,
            cec: !!display,
            network: setup.addresses,
            quota: config.quota,
            displayError:
              config.CEC_DEVICE && !display
                ? "CEC adapter or cec-ctl unavailable."
                : schedule.error,
            timezone,
          },
        });
      });
      api.post("/playback", async (request) => {
        const command = action.parse(request.body);
        await store.update((state) => control(state, command));
        cards?.dismiss();
        await engine.sync(
          command.action === "show" || command.action === "playlist",
        );
        return ok.parse({ ok: true });
      });
      api.post("/media", async (request, reply) => {
        const items = await library.upload(request);
        cards?.dismiss();
        if (store.current.playback.mediaId === items[0].id) await engine.sync();
        reply.code(201);
        return uploads.parse({ media: items });
      });
      api.get("/media/:id", async (request, reply) => {
        const item = findMedia(store.current, params.parse(request.params).id);
        return reply.sendFile(filename(item), library.root);
      });
      api.get("/media/:id/preview", async (request, reply) => {
        const item = findMedia(store.current, params.parse(request.params).id);
        await library.ensurePreview(item);
        reply.header("Cache-Control", "private, no-cache");
        return reply.sendFile(item.id + ".jpg", library.previews);
      });
      api.patch("/media/:id", async (request) => {
        const { id } = params.parse(request.params);
        const { name } = rename.parse(request.body);
        const updated = await store.update((state) => {
          findMedia(state, id).name = name;
        });
        return media.parse(findMedia(updated, id));
      });
      api.delete("/media/:id", async (request) => {
        const { id } = params.parse(request.params);
        const item = findMedia(store.current, id);
        await store.update((state) => deleteMedia(state, id));
        await engine.sync();
        await library.remove(item);
        return ok.parse({ ok: true });
      });
    },
    { prefix: "/api" },
  );
  return app;
}
