import { resolve } from "node:path";
import { z } from "zod";

const env = z.object({
  HOST: z.string().default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  DATA_DIR: z.string().min(1).default("data"),
  PLAYER: z.enum(["mock", "mpv"]).default("mock"),
  MPV_SOCKET: z.string().default("/run/stillframe-mpv/player.sock"),
  MAX_UPLOAD_MB: z.coerce.number().positive().max(32768).default(1024),
  MAX_STORAGE_MB: z.coerce.number().positive().optional(),
  MAX_FILES: z.coerce.number().int().min(1).max(100).default(20),
  SECURE_COOKIE: z.enum(["true", "false"]).default("false"),
  CEC_DEVICE: z
    .string()
    .regex(/^\/dev\/cec\d+$/)
    .optional(),
  NETWORK: z.enum(["mock", "nm", "off"]).optional(),
  FRAME_ID: z
    .string()
    .regex(/^[A-F0-9]{8}$/)
    .optional(),
});
export function config(source: NodeJS.ProcessEnv = process.env) {
  const values = env.parse(source);
  const password = source.FRAME_PASSWORD;
  const network = values.NETWORK ?? (password ? "off" : "mock");
  if (
    network === "off" &&
    (!password || password.length < 12 || password.length > 256)
  ) {
    throw new Error("Set a staging FRAME_PASSWORD of 12–256 characters.");
  }
  if (network === "nm" && !values.FRAME_ID)
    throw new Error("Missing device ID.");
  if (network === "mock" && values.HOST !== "127.0.0.1")
    throw new Error("Mock setup requires loopback.");
  return {
    ...values,
    network,
    password: network === "off" ? password : undefined,
    data: resolve(values.DATA_DIR),
    maxBytes: Math.floor(values.MAX_UPLOAD_MB * 1024 ** 2),
    quota: values.MAX_STORAGE_MB
      ? Math.floor(values.MAX_STORAGE_MB * 1024 ** 2)
      : null,
    secure: values.SECURE_COOKIE === "true",
  };
}
export type Config = ReturnType<typeof config>;
