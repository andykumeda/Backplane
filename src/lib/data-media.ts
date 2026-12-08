import { lookup } from "node:dns/promises";
import { get } from "node:https";
import ipaddr from "ipaddr.js";
import sharp from "sharp";
import { dataConfig } from "./data-config";
import { DataError, httpsUrl } from "./data-schema";

export function isPublicAddress(address: string) {
  try {
    return ipaddr.process(address).range() === "unicast";
  } catch {
    return false;
  }
}

export function imageType(bytes: Buffer) {
  if (bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")))
    return "image/png";
  if (
    bytes.length > 3 &&
    bytes[0] === 255 &&
    bytes[1] === 216 &&
    bytes[2] === 255
  )
    return "image/jpeg";
  if (
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  )
    return "image/webp";
  return null;
}

export async function normalizeImage(bytes: Buffer) {
  const config = dataConfig();
  const type = imageType(bytes);
  if (!type)
    throw new DataError(400, "Only PNG, JPEG and WebP images are supported.");
  try {
    const normalized = await sharp(bytes, {
      limitInputPixels: config.BACKPLANE_MEDIA_MAX_PIXELS,
      failOn: "warning",
    })
      .rotate()
      .timeout({ seconds: Math.ceil(config.BACKPLANE_MEDIA_TIMEOUT_MS / 1000) })
      .toBuffer();
    if (normalized.length > config.BACKPLANE_MEDIA_MAX_BYTES)
      throw new DataError(413, "Normalized image exceeds size limit.");
    return { bytes: normalized, type };
  } catch (error) {
    if (error instanceof DataError) throw error;
    throw new DataError(
      400,
      "Image data is invalid or exceeds the configured pixel limit.",
    );
  }
}
export async function importImage(urlText: string, path: string) {
  const url = new URL(httpsUrl.parse(urlText));
  const config = dataConfig();
  const signal = AbortSignal.timeout(config.BACKPLANE_MEDIA_TIMEOUT_MS);
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = await lookup(hostname, { all: true }).catch(() => {
    throw new DataError(400, "Image hostname could not be resolved.");
  });
  if (
    !addresses.length ||
    addresses.some((record) => !isPublicAddress(record.address))
  )
    throw new DataError(400, "Image URL must resolve to a public address.");
  // Connect to the vetted IP while retaining the original TLS identity and Host.
  const bytes = await new Promise<Buffer>((resolve, reject) => {
    const request = get(
      {
        hostname: addresses[0].address,
        port: url.port || 443,
        path: url.pathname + url.search,
        servername: hostname,
        headers: { Host: url.host, Accept: "image/png,image/jpeg,image/webp" },
        signal,
        agent: false,
      },
      (response) => {
        if (
          response.statusCode !== 200 ||
          Number(response.headers["content-length"]) >
            config.BACKPLANE_MEDIA_MAX_BYTES
        ) {
          response.destroy();
          reject(
            new DataError(
              400,
              "Image must be directly downloadable and within the configured size limit.",
            ),
          );
          return;
        }
        const chunks: Buffer[] = [];
        let length = 0;
        response.on("error", reject);
        response.on("data", (chunk: Buffer) => {
          length += chunk.length;
          if (length > config.BACKPLANE_MEDIA_MAX_BYTES) {
            response.destroy(new DataError(413, "Image too large."));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => resolve(Buffer.concat(chunks)));
      },
    );
    request.on("error", reject);
  }).catch((error) => {
    throw error instanceof DataError
      ? error
      : new DataError(400, "Image download failed.");
  });
  const normalized = await normalizeImage(bytes);
  const result = await storageRequest(path, {
    method: "POST",
    body: new Uint8Array(normalized.bytes),
    headers: { "Content-Type": normalized.type },
  });
  if (!result.ok)
    throw new DataError(502, "Private image storage rejected the upload.");
}

export function storageRequest(path: string, init: RequestInit = {}) {
  const { SUPABASE_STORAGE_URL, SUPABASE_STORAGE_TOKEN, SUPABASE_API_KEY } =
    process.env;
  if (!SUPABASE_STORAGE_URL || !SUPABASE_STORAGE_TOKEN || !SUPABASE_API_KEY)
    throw new DataError(503, "Private image storage is unavailable.");
  const config = dataConfig();
  const headers = new Headers(init.headers);
  headers.set("Authorization", "Bearer " + SUPABASE_STORAGE_TOKEN);
  headers.set("apikey", SUPABASE_API_KEY);
  return fetch(
    SUPABASE_STORAGE_URL.replace(/\/$/, "") +
      "/object/" +
      config.BACKPLANE_MEDIA_BUCKET +
      "/" +
      path,
    {
      ...init,
      headers,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(config.BACKPLANE_MEDIA_TIMEOUT_MS),
    },
  );
}
