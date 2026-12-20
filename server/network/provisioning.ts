import { randomBytes, randomInt } from "node:crypto";
import { join } from "node:path";
import { rm } from "node:fs/promises";
import {
  firstSetup,
  recoverySetup,
  wifi,
  type Phase,
  type SetupStatus,
  type Wifi,
} from "../../shared/schema.js";
import type { Config } from "../config.js";
import { Problem, read, save, type Store } from "../store.js";
import { gateway, mockCode, type Hotspot, type Network } from "./adapter.js";
import { makeOwner, verifier, type Owner } from "./owner.js";

export type Screen =
  | { kind: "starting"; retrying: boolean }
  | {
      kind: "setup";
      hotspot: Hotspot;
      code: string;
      recovery: boolean;
      failed: boolean;
    }
  | { kind: "connecting" }
  | { kind: "factory"; code: string }
  | { kind: "access"; code: string }
  | {
      kind: "progress";
      step:
        | "checking"
        | "release"
        | "photos"
        | "network"
        | "ready"
        | "retry"
        | "rejected";
    }
  | { kind: "home"; url: string; ipUrl: string | null }
  | null;

const minute = 60_000;

export class Provisioning {
  phase: Phase = "connecting";
  owner?: Owner;
  generation = 0;
  private ip: string | null = null;
  private code = "";
  private codeExpires = 0;
  private ticket?: { token: string; until: number };
  private message: string | null = null;
  private ap?: Hotspot;
  private timer?: NodeJS.Timeout;
  private handoff?: NodeJS.Timeout;
  private closed = false;
  private readonly ownerPath: string;
  private readonly resetPath: string;

  constructor(
    private config: Config,
    private store: Store,
    private network: Network,
    readonly display: (card: Screen) => void,
  ) {
    this.ownerPath = join(config.data, "owner.json");
    this.resetPath = join(config.data, "reset.json");
  }

  get management() {
    return this.phase === "connected";
  }
  get addresses() {
    if (this.config.network === "off") return null;
    const hostname =
      "pictureframe-" +
      (this.config.FRAME_ID ?? "DEADBEEF").toLowerCase() +
      ".local";
    const url = (host: string) =>
      "http://" + host + ":" + this.config.PORT + "/";
    return { url: url(hostname), ipUrl: this.ip ? url(this.ip) : null };
  }

  async start() {
    if (this.config.password) {
      this.owner = await makeOwner(this.config.password);
      this.phase = "connected";
      return;
    }
    const owner = await read(this.ownerPath);
    if (owner !== undefined) this.owner = verifier.parse(owner);
    const reset = await read(this.resetPath);
    if (reset === "network") return this.finishNetworkReset();
    if (reset !== undefined)
      throw new Error(
        "Unexpected legacy reset marker. No data has been erased.",
      );
    if (!this.owner) {
      if (this.config.network !== "nm") return this.openHotspot();
      // Start HDMI and HTTP while NetworkManager brings up the radio.
      this.display({ kind: "starting", retrying: false });
      void this.openHotspot();
      return;
    }
    if (this.config.network === "nm") void this.checkLink(0);
    else await this.checkLink(0);
  }

  private schedule(work: () => Promise<void>, delay: number) {
    clearTimeout(this.timer);
    if (!this.closed) this.timer = setTimeout(() => void work(), delay);
  }

  // A successful local DHCP lease is enough, including on an isolated LAN.
  private async checkLink(failures: number): Promise<void> {
    const previous = this.generation;
    const address = await this.network.address().catch(() => null);
    if (this.closed || previous !== this.generation) return;
    if (address) {
      const changed = address !== this.ip;
      this.ip = address;
      this.phase = "connected";
      if (changed && !this.store.current.playback.mediaId) this.showAddress();
      return this.schedule(() => this.checkLink(0), 20_000);
    }
    this.ip = null;
    if (failures >= 3) return this.openHotspot();
    const activated = await this.network.reconnect().then(
      () => true,
      () => false,
    );
    if (previous === this.generation)
      this.schedule(
        () => this.checkLink(failures + 1),
        activated ? 1000 : 20_000,
      );
  }

  private lock() {
    this.generation++;
    this.phase = "connecting";
    this.ticket = undefined;
    this.ap = undefined;
    this.message = null;
    this.ip = null;
    clearTimeout(this.timer);
  }

  private async openHotspot(failed = false): Promise<void> {
    this.lock();
    try {
      this.ap = await this.network.hotspot();
    } catch {
      if (this.closed) return;
      this.message = "Starting the setup network. Please wait a moment.";
      if (!this.owner) this.display({ kind: "starting", retrying: true });
      return this.schedule(() => this.openHotspot(failed), 15_000);
    }
    if (this.closed) return;
    this.phase = this.owner ? "recovery" : "unconfigured";
    if (failed)
      this.message =
        "Couldn’t join Wi-Fi. Check the network name and password, then try again.";
    this.refreshCode();
    this.schedule(() => this.checkHotspot(), 30_000);
  }

  private refreshCode() {
    if (!this.ap) return;
    this.code =
      this.config.network === "mock"
        ? mockCode
        : randomInt(1_000_000).toString().padStart(6, "0");
    this.codeExpires = Date.now() + 10 * minute;
    this.display({
      kind: "setup",
      hotspot: this.ap,
      code: this.code,
      recovery: !!this.owner,
      failed: !!this.message,
    });
  }

  private async checkHotspot() {
    const current = this.ap;
    const active = await this.network.hotspotActive().catch(() => false);
    if (this.closed || !current || current !== this.ap) return;
    if (!active) return this.openHotspot();
    if (Date.now() >= this.codeExpires) this.refreshCode();
    this.schedule(() => this.checkHotspot(), 30_000);
  }

  status(token?: string): SetupStatus {
    if (this.ticket && this.ticket.until <= Date.now()) {
      this.ticket = undefined;
      this.phase = this.owner ? "recovery" : "unconfigured";
    }
    return {
      phase: this.phase,
      recovery: !!this.owner && !this.management,
      paired: !!this.ticket && this.ticket.token === token,
      message: this.message,
    };
  }

  pair(code: string) {
    if (Date.now() >= this.codeExpires) this.refreshCode();
    if (!this.ap || code !== this.code)
      throw new Problem(
        401,
        "Check the six digits on the frame and try again.",
      );
    this.phase = "provisioning";
    this.ticket = {
      token: randomBytes(32).toString("hex"),
      until: Date.now() + 10 * minute,
    };
    return this.ticket.token;
  }

  networks(token?: string) {
    if (!this.status(token).paired || !this.ap)
      throw new Problem(401, "Pair with the frame again.");
    return this.ap.networks;
  }

  connect(token: string | undefined, body: unknown) {
    this.networks(token);
    const details = this.owner ? undefined : firstSetup.parse(body);
    const recovery = this.owner ? recoverySetup.parse(body) : undefined;
    const { ssid, password } = (details ?? recovery)!;
    const credentials = wifi.parse({ ssid, password });
    this.lock();
    // Let the phone receive the 202 and display the next steps before losing the radio.
    this.handoff = setTimeout(
      () =>
        void this.join(
          credentials,
          details?.frameName,
          details?.ownerPassword ?? recovery?.newPassword,
        ),
      this.config.network === "mock" ? 50 : 1800,
    );
  }

  private async join(
    credentials: Wifi,
    frameName?: string,
    newPassword?: string,
  ) {
    this.display({ kind: "connecting" });
    try {
      await this.network.join(credentials);
      const ip = await this.network.address();
      if (!ip || ip === gateway) throw new Error("No home address");
      if (frameName)
        await this.store.update((state) => {
          state.settings.frameName = frameName;
        });
      if (newPassword) await this.changePassword(newPassword);
      this.ip = ip;
      this.phase = "connected";
      this.showAddress();
      this.schedule(() => this.checkLink(0), 20_000);
    } catch {
      await this.openHotspot(true);
    }
  }

  showAddress() {
    const addresses = this.addresses;
    if (!addresses || !this.management)
      throw new Problem(409, "Connect the frame to Wi-Fi first.");
    this.display({ kind: "home", ...addresses });
  }

  async changePassword(password: string) {
    const owner = await makeOwner(password);
    await save(this.ownerPath, owner);
    this.owner = owner;
    this.generation++;
    if (this.management) this.schedule(() => this.checkLink(0), 20_000);
  }

  async resetNetwork() {
    if (!this.management || !this.addresses)
      throw new Problem(409, "Frame unavailable.");
    this.lock();
    try {
      await save(this.resetPath, "network");
    } catch (error) {
      this.phase = "connected";
      this.schedule(() => this.checkLink(0), 1000);
      throw error;
    }
    this.handoff = setTimeout(
      () => void this.finishNetworkReset(),
      this.config.network === "mock" ? 50 : 1500,
    );
  }

  private async finishNetworkReset(): Promise<void> {
    try {
      await this.network.forget();
      await rm(this.resetPath, { force: true });
    } catch {
      return this.schedule(() => this.finishNetworkReset(), 15_000);
    }
    await this.openHotspot();
  }

  close() {
    this.closed = true;
    clearTimeout(this.timer);
    clearTimeout(this.handoff);
  }
}
