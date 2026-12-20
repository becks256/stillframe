import { setTimeout as wait } from "node:timers/promises";

// HTTP can be ready while NetworkManager is still starting setup Wi-Fi.
const url = new URL(`http://127.0.0.1:${process.argv[2]}/api/setup`);
const deadline = Date.now() + 105_000;
while (Date.now() < deadline) {
  try {
    const response = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(2000),
    });
    if (response.ok && typeof (await response.json()).phase === "string")
      process.exit(0);
  } catch {
    // The socket may not be listening yet.
  }
  await wait(1000);
}
process.exitCode = 1;
