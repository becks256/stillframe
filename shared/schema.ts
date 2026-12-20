import { z } from "zod";

export const id = z.uuid();
export const name = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^/\\\x00-\x1f\x7f]+$/)
  .refine((value) => value !== "." && value !== "..");
export const rename = z.strictObject({ name });
export const login = z.strictObject({ password: z.string().min(1).max(256) });
export const ok = z.strictObject({ ok: z.literal(true) });
export const failure = z.strictObject({ error: z.string() });
export const media = z.strictObject({
  id,
  name,
  kind: z.enum(["photo", "gif", "video"]),
  ext: z.enum(["jpg", "png", "webp", "gif", "mp4", "webm"]),
  bytes: z.int().positive(),
  added: z.iso.datetime(),
  width: z.int().positive(),
  height: z.int().positive(),
  seconds: z.number().nonnegative().nullable(),
});
export type Media = z.infer<typeof media>;
export const uploads = z.strictObject({ media: z.array(media) });

export const scale = z.enum(["fit", "fill", "stretch"]);
export type Scale = z.infer<typeof scale>;
const duration = z.int().min(1).max(86400);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const settings = z.strictObject({
  frameName: name,
  defaultPlaylist: id.nullable(),
  duration,
  scale,
  orientation: z
    .union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)])
    .default(0),
  autoplay: z.boolean(),
  schedule: z
    .strictObject({ enabled: z.boolean(), sleep: time, wake: time })
    .refine(
      (s) => !s.enabled || s.sleep !== s.wake,
      "Choose different sleep and wake times",
    ),
});
export type Settings = z.infer<typeof settings>;
export const playlistInput = z.strictObject({
  name,
  items: z
    .array(id)
    .max(5000)
    .refine((items) => new Set(items).size === items.length),
  shuffle: z.boolean(),
  repeat: z.boolean(),
  duration: duration.nullable(),
});
export const playlist = playlistInput.extend({ id });
export type Playlist = z.infer<typeof playlist>;
export type PlaylistInput = z.infer<typeof playlistInput>;
export const playback = z.strictObject({
  mediaId: id.nullable(),
  playlistId: id.nullable(),
  paused: z.boolean(),
  order: z.array(id),
});
export type Playback = z.infer<typeof playback>;
export const catalog = z.strictObject({
  version: z.literal(1),
  media: z.array(media),
  playlists: z.array(playlist),
  settings,
  playback,
});
export type Catalog = z.infer<typeof catalog>;

export const action = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("show"), id }),
  z.strictObject({ action: z.literal("playlist"), id }),
  z.strictObject({
    action: z.enum(["play", "pause", "next", "previous", "stop"]),
  }),
]);
export type Action = z.infer<typeof action>;

export const device = z.strictObject({
  online: z.boolean(),
  player: z.enum(["mock", "mpv"]),
  error: z.string().nullable(),
  free: z.number().nonnegative(),
  total: z.number().nonnegative(),
  maxBytes: z.int().positive(),
  maxFiles: z.int().positive(),
  quota: z.number().positive().nullable(),
  network: z
    .strictObject({ url: z.string(), ipUrl: z.string().nullable() })
    .nullable(),
  cec: z.boolean(),
  displayError: z.string().nullable(),
  timezone: z.string(),
});
export type Device = z.infer<typeof device>;
export const snapshot = catalog.extend({ device });
export type Snapshot = z.infer<typeof snapshot>;

export const phase = z.enum([
  "unconfigured",
  "provisioning",
  "connecting",
  "connected",
  "recovery",
]);
export type Phase = z.infer<typeof phase>;
export const setupStatus = z.strictObject({
  phase,
  recovery: z.boolean(),
  paired: z.boolean(),
  message: z.string().nullable(),
});
export type SetupStatus = z.infer<typeof setupStatus>;
export const accessPoint = z.strictObject({
  ssid: z.string(),
  signal: z.int().min(0).max(100),
});
export type AccessPoint = z.infer<typeof accessPoint>;
export const pairing = z.strictObject({ code: z.string().regex(/^\d{6}$/) });
export const wifi = z.strictObject({
  ssid: z
    .string()
    .min(1)
    .max(32)
    .regex(/^[^\x00-\x1f\x7f]+$/)
    .refine((value) => new TextEncoder().encode(value).length <= 32),
  password: z.string().regex(/^(?:[ -~]{8,63}|[a-fA-F0-9]{64})$/),
});
export type Wifi = z.infer<typeof wifi>;
export const firstSetup = wifi.extend({
  frameName: name,
  ownerPassword: z.string().min(8).max(128),
});
export const replacementPassword = z.string().min(8).max(128);
export const recoverySetup = wifi.extend({
  newPassword: replacementPassword.optional(),
});
export const recoverAccess = pairing.extend({
  newPassword: replacementPassword,
});
export const factoryReset = pairing.extend({
  confirmation: z.literal("ERASE"),
});
