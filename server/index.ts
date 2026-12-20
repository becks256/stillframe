import { createApp } from "./app.js";
import { config } from "./config.js";

if (process.getuid?.() === 0)
  throw new Error("Run Stillframe as an unprivileged user.");

const dev = process.argv.includes("--dev");
const options = config();
const app = await createApp(options);
if (dev) {
  const { createServer } = await import("vite");
  const vite = await createServer({
    server: {
      host: "127.0.0.1",
      proxy: {
        "/api": {
          target: "http://" + options.HOST + ":" + options.PORT,
          changeOrigin: false,
        },
      },
    },
  });
  await vite.listen();
  vite.printUrls();
  app.addHook("onClose", () => vite.close());
}

await app.listen({ host: options.HOST, port: options.PORT });

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    void app.close();
  });
}
