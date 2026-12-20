import type { AccessPoint, Wifi } from "../../shared/schema.js";

export const gateway = "10.42.0.1";
export const mockCode = "246810";
export type Hotspot = {
  ssid: string;
  password: string;
  networks: AccessPoint[];
};

export interface Network {
  hotspot(): Promise<Hotspot>;
  hotspotActive(): Promise<boolean>;
  join(credentials: Wifi): Promise<void>;
  address(): Promise<string | null>;
  reconnect(): Promise<void>;
  forget(): Promise<void>;
}

export class MockNetwork implements Network {
  connected = true;
  async hotspot() {
    this.connected = false;
    return {
      ssid: "PictureFrame-DEADBEEF",
      password: "mock-hotspot-only",
      networks: [
        { ssid: "Maple House", signal: 95 },
        { ssid: "Garden Studio", signal: 72 },
        { ssid: "Upstairs", signal: 53 },
      ],
    };
  }
  async join({ password }: Wifi) {
    this.connected = password !== "wrongpass";
  }
  async hotspotActive() {
    return !this.connected;
  }
  async address() {
    return this.connected ? "127.0.0.1" : null;
  }
  async reconnect() {
    if (!this.connected) throw new Error("Mock network unavailable");
  }
  async forget() {
    this.connected = false;
  }
}
