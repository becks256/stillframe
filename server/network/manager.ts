import { execFile } from "node:child_process";
import { createConnection, isIPv4 } from "node:net";
import { promisify } from "node:util";
import { z } from "zod";
import { wifi, type Wifi } from "../../shared/schema.js";
import { gateway, type Network } from "./adapter.js";

export const homeId = "b9176b42-0862-4bfe-92e0-9bbecd1051b2";
export const setupId = "99666b4d-bd32-4413-9b35-39d45fcdd607";
export const operation = z.discriminatedUnion("action", [
  z.strictObject({ action: z.enum(["hotspot", "reconnect", "forget"]) }),
  z.strictObject({ action: z.literal("join"), credentials: wifi }),
]);

const run = promisify(execFile);
export async function nmcli(...args: string[]) {
  const { stdout } = await run("/usr/bin/nmcli", ["--wait", "30", ...args], {
    env: { LC_ALL: "C.UTF-8", PATH: "/usr/bin:/bin" },
    timeout: 35_000,
    maxBuffer: 128 * 1024,
  });
  return stdout;
}

function request(input: z.infer<typeof operation>): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const socket = createConnection("/run/stillframe-network.sock");
    let output = "";
    socket.setEncoding("utf8");
    socket.setTimeout(95_000, () =>
      socket.destroy(new Error("Network request timed out")),
    );
    socket.once("connect", () => socket.write(JSON.stringify(input) + "\n"));
    socket.on("data", (chunk) => {
      output += chunk;
    });
    socket.on("error", reject);
    socket.on("end", () => {
      try {
        const result = JSON.parse(output);
        if (!result.ok) throw new Error();
        resolve(result.hotspot);
      } catch {
        reject(new Error("Network request failed"));
      }
    });
  });
}

export function homeAddress(output: string) {
  const [profile, address] = output.trim().split("\n");
  const ip = address?.split("/")[0];
  return profile === homeId &&
    ip &&
    isIPv4(ip) &&
    !ip.startsWith("169.254.") &&
    ip !== gateway
    ? ip
    : null;
}

export class NetworkManager implements Network {
  async hotspotActive() {
    const profile = await nmcli(
      "-g",
      "GENERAL.CON-UUID",
      "device",
      "show",
      "wlan0",
    );
    return profile.trim() === setupId;
  }
  async address() {
    return homeAddress(
      await nmcli(
        "-g",
        "GENERAL.CON-UUID,IP4.ADDRESS",
        "device",
        "show",
        "wlan0",
      ),
    );
  }
  async hotspot() {
    const result = await request({ action: "hotspot" });
    const { scan, ...credentials } = wifi
      .extend({ scan: z.string() })
      .parse(result);
    return { ...credentials, networks: parseScan(scan) };
  }
  async join(credentials: Wifi) {
    await request({ action: "join", credentials });
  }
  async reconnect() {
    await request({ action: "reconnect" });
  }
  async forget() {
    await request({ action: "forget" });
  }
}

export function parseScan(output: string) {
  const networks = new Map<string, number>();
  for (const line of output.split("\n")) {
    const split = line.lastIndexOf(":");
    const ssid = line.slice(0, split);
    const signal = Number(line.slice(split + 1));
    if (split <= 0 || !Number.isInteger(signal) || signal < 0 || signal > 100)
      continue;
    networks.set(ssid, Math.max(signal, networks.get(ssid) ?? 0));
  }
  return Array.from(networks, ([ssid, signal]) => ({ ssid, signal }))
    .sort((a, b) => b.signal - a.signal)
    .slice(0, 64);
}
