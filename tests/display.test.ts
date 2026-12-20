import test from "node:test";
import assert from "node:assert/strict";
import type { FastifyBaseLogger } from "fastify";
import { awakeAt, cecDisplay, DisplaySchedule } from "../server/display.js";

const logger = { warn() {} } as unknown as FastifyBaseLogger;
test("schedule respects local times, midnight and boundary minutes", () => {
  const day = { wake: "07:00", sleep: "22:00", enabled: true };
  assert.equal(awakeAt(day, "06:59"), false);
  assert.equal(awakeAt(day, "07:00"), true);
  assert.equal(awakeAt(day, "22:00"), false);
  const night = { wake: "20:00", sleep: "03:00", enabled: true };
  assert.equal(awakeAt(night, "00:00"), true);
  assert.equal(awakeAt(night, "03:00"), false);
  assert.equal(awakeAt(night, "20:00"), true);
});

test("CEC unavailable or rejected remains nonfatal with no repeated commands", async () => {
  assert.equal(await cecDisplay("/dev/nonexistent-frame-cec"), undefined);
  const calls: boolean[] = [];
  const schedule = { wake: "07:00", sleep: "22:00", enabled: true };
  const control = new DisplaySchedule(
    {
      async power(awake) {
        calls.push(awake);
        if (!awake) throw new Error("Unsupported");
      },
    },
    () => schedule,
    logger,
  );
  await control.update(new Date(2025, 0, 1, 23));
  await control.update(new Date(2025, 0, 1, 23, 10));
  assert.match(control.error!, /CEC/);
  schedule.enabled = false;
  await control.update();
  assert.deepEqual(calls, [false, true]);
  assert.equal(control.error, null);
});
