import { z } from "zod";

const positive = (fallback: number, max: number) =>
  z.coerce.number().int().min(1).max(max).default(fallback);
const schema = z.object({
  BACKPLANE_RATE_REQUESTS: positive(120, 100000),
  BACKPLANE_RATE_WINDOW_SECONDS: positive(60, 86400),
  BACKPLANE_MEDIA_MAX_BYTES: positive(5242880, 20000000),
  BACKPLANE_MEDIA_MAX_PIXELS: positive(16000000, 40000000),
  BACKPLANE_MEDIA_TIMEOUT_MS: positive(12000, 60000),
  BACKPLANE_MEDIA_BUCKET: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{0,62}$/)
    .default("backplane-media"),
});
export function dataConfig() {
  return schema.parse(process.env);
}
