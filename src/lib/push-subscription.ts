import { ECDH } from "node:crypto";
import { z } from "zod";
import { validEndpoint } from "../../deploy/push-endpoint.mjs";

export function parseSubscription(input: unknown, allowedHosts: string) {
  const subscription = z.object({
    endpoint: z.string().refine(value => validEndpoint(value, allowedHosts)),
    keys: z.object({
      p256dh: z.string().regex(/^B[A-Za-z0-9_-]{86}$/),
      auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
    }),
  }).parse(input);
  const key = Buffer.from(subscription.keys.p256dh, "base64url");
  if (key[0] !== 4) throw new Error("Invalid subscription key");
  ECDH.convertKey(key, "prime256v1");
  return subscription;
}
