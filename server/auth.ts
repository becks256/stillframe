import { randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Config } from "./config.js";
import {
  factoryReset,
  login,
  pairing,
  recoverAccess,
} from "../shared/schema.js";
import { MonitorChallenge, type FactoryRestore } from "./factory.js";
import { gateway } from "./network/adapter.js";
import { matches } from "./network/owner.js";
import type { Provisioning } from "./network/provisioning.js";
import { Problem } from "./store.js";

const ttl = 12 * 3600;
const cookie = "stillframe";

export function localAddress(ip: string) {
  const addr = ip.replace(/^::ffff:/, "");
  return (
    addr === "::1" ||
    /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|f[cd][\da-f]{2}:)/i.test(
      addr,
    )
  );
}

export function protect(
  api: FastifyInstance,
  config: Config,
  setup: Provisioning,
  restore: FactoryRestore,
) {
  const resetCode = new MonitorChallenge();
  const accessCode = new MonitorChallenge();
  let nextRecovery = 0;
  const mock = config.network === "mock";
  const sessions = new Map<string, { expiry: number; generation: number }>();
  const attempts = new Map<string, { count: number; until: number }>();
  const options = {
    path: "/",
    httpOnly: true,
    sameSite: "strict",
    secure: config.secure,
  } as const;
  let checking = false;
  const writes = new Set<FastifyRequest>();

  function throttle(key: string) {
    const now = Date.now();
    for (const [id, value] of attempts)
      if (value.until <= now) attempts.delete(id);
    const entry = attempts.get(key) ?? { count: 0, until: now + 60_000 };
    if (entry.count >= 6 || checking)
      throw new Problem(429, "Try again in a minute.");
    entry.count++;
    attempts.set(key, entry);
  }

  async function authenticate(request: FastifyRequest, password: string) {
    throttle(request.ip);
    const owner = setup.owner;
    checking = true;
    try {
      if (
        !owner ||
        !(await matches(owner, password)) ||
        owner !== setup.owner ||
        !setup.management
      ) {
        throw new Problem(401, "Incorrect frame password.");
      }
    } finally {
      checking = false;
    }
    attempts.delete(request.ip);
  }

  api.addHook("onRequest", async (request) => {
    const write = !["GET", "HEAD"].includes(request.method);
    if (write) {
      const origin = request.headers.origin;
      const protocol = config.secure && setup.management ? "https" : "http";
      if (
        request.headers["x-stillframe"] !== "1" ||
        (origin && origin !== protocol + "://" + request.headers.host)
      ) {
        throw new Problem(403, "Open this frame directly to make changes.");
      }
    }
    const route = request.routeOptions.url!;
    if (route === "/api/setup") return;
    const hotspot =
      request.socket.localAddress === gateway &&
      request.ip.startsWith("10.42.0.");
    if (route.startsWith("/api/setup/")) {
      if (setup.management || (config.network === "nm" && !hotspot)) {
        throw new Problem(403, "Join the setup Wi-Fi shown on the frame.");
      }
      return;
    }
    if (!setup.management || hotspot)
      throw new Problem(401, "Finish Wi-Fi setup first.");
    if (write && restore.pending)
      throw new Problem(409, "Factory restoration is in progress.");
    if (route === "/api/login") return;
    if (route.startsWith("/api/access/")) {
      if (!setup.addresses)
        throw new Problem(
          403,
          "Use the temporary password printed during preparation.",
        );
      return;
    }
    const session = sessions.get(request.cookies[cookie] ?? "");
    if (
      !session ||
      session.expiry <= Date.now() ||
      session.generation !== setup.generation
    ) {
      throw new Problem(401, "Sign in to your frame.");
    }
    if (write) writes.add(request);
  });
  api.addHook("onResponse", async (request) => {
    writes.delete(request);
  });
  api.addHook("onRequestAbort", async (request) => {
    writes.delete(request);
  });

  api.get("/setup", async (request) => setup.status(request.cookies.pair));
  api.post("/setup/pair", async (request, reply) => {
    const { code } = pairing.parse(request.body);
    throttle("pair");
    const token = setup.pair(code);
    attempts.delete("pair");
    reply.setCookie("pair", token, { ...options, secure: false, maxAge: 600 });
    return setup.status(token);
  });
  api.get("/setup/networks", async (request) =>
    setup.networks(request.cookies.pair),
  );
  api.post("/setup/connect", async (request, reply) => {
    setup.connect(request.cookies.pair, request.body);
    reply.clearCookie("pair", { path: "/" }).code(202);
    return setup.status();
  });
  // Recovery requires the person at the monitor and never creates a signed-in session.
  api.post("/access/code", async (_request, reply) => {
    if (Date.now() < nextRecovery)
      throw new Problem(
        429,
        "Please wait two minutes before requesting a new code.",
      );
    resetCode.cancel();
    const client = randomBytes(32).toString("hex");
    const code = accessCode.issue(client + setup.generation, mock);
    nextRecovery = Date.now() + 120_000;
    setup.display({ kind: "access", code });
    reply.setCookie("recovery", client, { ...options, maxAge: 120 });
    return { ok: true };
  });
  api.post("/access/recover", async (request, reply) => {
    const { code, newPassword } = recoverAccess.parse(request.body);
    if (
      !accessCode.consume(
        request.cookies.recovery + String(setup.generation),
        code,
      )
    ) {
      throw new Problem(
        403,
        "That code is incorrect or expired. Request a new code.",
      );
    }
    await setup.changePassword(newPassword);
    sessions.clear();
    resetCode.cancel();
    reply.clearCookie("recovery", { path: "/" });
    setup.display(null);
    return { ok: true };
  });
  api.post("/login", async (request, reply) => {
    await authenticate(request, login.parse(request.body).password);
    const now = Date.now();
    for (const [key, session] of sessions)
      if (session.expiry <= now) sessions.delete(key);
    if (sessions.size >= 50) sessions.delete(sessions.keys().next().value!);
    const token = randomBytes(32).toString("hex");
    sessions.set(token, {
      expiry: now + ttl * 1000,
      generation: setup.generation,
    });
    reply.setCookie(cookie, token, { ...options, maxAge: ttl });
    return { ok: true };
  });
  api.post("/logout", async (request, reply) => {
    if (resetCode.cancel(request.cookies[cookie])) setup.display(null);
    sessions.delete(request.cookies[cookie]!);
    reply.clearCookie(cookie, { path: "/" });
    return { ok: true };
  });
  api.post("/display/qr", async () => {
    setup.showAddress();
    return { ok: true };
  });
  api.post("/reset/network", async (_request, reply) => {
    if (writes.size > 1)
      throw new Problem(409, "Wait for other changes to finish first.");
    await setup.resetNetwork();
    sessions.clear();
    reply.clearCookie(cookie, { path: "/" }).code(202);
    return setup.status();
  });

  api.post("/reset/factory/code", async (request) => {
    if (!setup.addresses)
      throw new Problem(409, "Finish gift preparation first.");
    await authenticate(request, login.parse(request.body).password);
    accessCode.cancel();
    const code = resetCode.issue(request.cookies[cookie]!, mock);
    setup.display({ kind: "factory", code });
    return { ok: true };
  });

  api.delete("/reset/factory/code", async (request) => {
    if (resetCode.cancel(request.cookies[cookie])) setup.display(null);
    return { ok: true };
  });

  api.post("/reset/factory", async (request, reply) => {
    const { code } = factoryReset.parse(request.body);
    if (writes.size > 1)
      throw new Problem(409, "Wait for other changes to finish first.");
    if (!resetCode.consume(request.cookies[cookie]!, code)) {
      throw new Problem(
        403,
        "Incorrect or expired code. Request a new code on the monitor.",
      );
    }
    restore.start();
    setup.display({ kind: "progress", step: "checking" });
    reply.code(202);
    return { ok: true };
  });

  api.get("/reset/factory", async () => restore.status());
  const monitor = setInterval(() => {
    if (!restore.pending) return;
    restore.poll();
    if (restore.status().error && setup.management) {
      setup.display({ kind: "progress", step: "rejected" });
    }
  }, 1500);
  api.addHook("onClose", async () => {
    clearInterval(monitor);
  });
}
