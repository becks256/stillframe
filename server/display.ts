import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { promisify } from "node:util";
import type { FastifyBaseLogger } from "fastify";
import type { Settings } from "../shared/schema.js";

const run = promisify(execFile);
type Schedule = Settings["schedule"];

export interface Display {
  power(awake: boolean): Promise<void>;
}

export async function cecDisplay(
  device?: string,
): Promise<Display | undefined> {
  if (!device) return;
  const binary = "/usr/bin/cec-ctl";
  try {
    await access(binary, constants.X_OK);
    await access(device, constants.R_OK | constants.W_OK);
  } catch {
    return;
  }
  return {
    async power(awake) {
      const { stdout, stderr } = await run(
        binary,
        [
          "-d",
          device,
          "--playback",
          "--to",
          "0",
          awake ? "--image-view-on" : "--standby",
        ],
        { timeout: 8000, maxBuffer: 16384 },
      );
      if (/NACK|failed|timed out|error/i.test(stdout + stderr))
        throw new Error("CEC command failed");
    },
  };
}

export function awakeAt(schedule: Schedule, time: string) {
  const { wake, sleep } = schedule;
  return wake < sleep
    ? time >= wake && time < sleep
    : time >= wake || time < sleep;
}

export class DisplaySchedule {
  error: string | null = null;
  private awake?: boolean;
  private running = false;
  private timer?: NodeJS.Timeout;

  constructor(
    private display: Display | undefined,
    private settings: () => Schedule,
    private log: FastifyBaseLogger,
  ) {}

  start() {
    if (!this.display) return;
    void this.update();
    this.timer = setInterval(() => void this.update(), 30000);
  }

  async update(now = new Date()) {
    if (!this.display || this.running) return;
    const schedule = this.settings();
    const next = schedule.enabled
      ? awakeAt(schedule, now.toTimeString().slice(0, 5))
      : undefined;
    if (this.awake === next) return;
    this.running = true;
    try {
      if (next !== undefined || this.awake === false)
        await this.display.power(next ?? true);
      this.error = null;
    } catch (error) {
      this.error =
        "Monitor did not accept the HDMI-CEC request. Check the cable and display settings.";
      this.log.warn({ err: error }, "Display power request failed");
    } finally {
      // A monitor without CEC must not cause a stream of retries.
      this.awake = next;
      this.running = false;
    }
  }

  close() {
    clearInterval(this.timer);
  }
}
