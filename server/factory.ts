import { randomInt } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Problem } from "./store.js";

export class MonitorChallenge {
  private pending?: { code: string; client: string; expires: number };

  issue(client: string, mock = false) {
    const code = mock
      ? "357924"
      : randomInt(1_000_000).toString().padStart(6, "0");
    this.pending = { code, client, expires: Date.now() + 120_000 };
    return code;
  }

  consume(client: string, code: string) {
    const pending = this.pending;
    if (!pending || client !== pending.client) return false;
    this.pending = undefined;
    return pending.expires > Date.now() && code === pending.code;
  }

  cancel(client?: string) {
    if (!this.pending || (client && client !== this.pending.client))
      return false;
    this.pending = undefined;
    return true;
  }
}

// systemd watches a single empty file. The worker accepts no payload or path from HTTP.
export class FactoryRestore {
  private readonly request: string;
  private readonly error: string;
  private checking = false;
  private failure: string | null = null;

  constructor(runtime: string) {
    this.request = join(runtime, "stillframe-request", "restore");
    this.error = join(runtime, "stillframe-restore", "error");
    this.checking = existsSync(this.request);
  }

  get pending() {
    return this.checking;
  }

  start() {
    try {
      writeFileSync(this.request, "", { flag: "wx", mode: 0o600 });
    } catch {
      throw new Problem(
        503,
        "The restore service is unavailable. Your frame has not changed.",
      );
    }
    this.checking = true;
    this.failure = null;
  }

  poll() {
    // Only a rejected preflight removes the request while the application is still running.
    if (this.checking && !existsSync(this.request) && existsSync(this.error)) {
      this.failure =
        readFileSync(this.error, "utf8") === "space"
          ? "There is not enough space to restore the gift. Your files are unchanged."
          : "The factory snapshot is missing or damaged. Your files are unchanged.";
      this.checking = false;
    }
  }

  status() {
    return { checking: this.checking, error: this.failure };
  }
}
