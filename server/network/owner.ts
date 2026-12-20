import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";

const derive = promisify(scrypt);
export const verifier = z.strictObject({
  salt: z.string().regex(/^[a-f0-9]{32}$/),
  hash: z.string().regex(/^[a-f0-9]{64}$/),
});
export type Owner = z.infer<typeof verifier>;

export async function makeOwner(
  password: string,
  salt = randomBytes(16).toString("hex"),
) {
  const key = (await derive(password, salt, 32)) as Buffer;
  return { salt, hash: key.toString("hex") };
}

export async function matches(owner: Owner, password: string) {
  const actual = await makeOwner(password, owner.salt);
  return timingSafeEqual(Buffer.from(actual.hash), Buffer.from(owner.hash));
}
