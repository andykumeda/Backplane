import { readFile } from "node:fs/promises";
import { storageRequest } from "../src/lib/data-media";

async function seedMedia() {
  if (!process.argv.includes("--local-fixtures"))
    throw new Error("Pass --local-fixtures to populate a development bucket.");
  for (const name of ["icon.png", "apple-icon.png"]) {
    const path = "seed/" + name;
    const prior = await storageRequest(path, { method: "HEAD" });
    if (prior.ok) continue;
    const bytes = await readFile("src/app/" + name);
    const uploaded = await storageRequest(path, {
      method: "POST",
      body: new Uint8Array(bytes),
      headers: { "Content-Type": "image/png" },
    });
    if (!uploaded.ok)
      throw new Error(
        "Could not upload " + path + " (HTTP " + uploaded.status + ").",
      );
  }
  console.log(
    "Local media uploaded. Run psql -v ON_ERROR_STOP=1 -v backplane_seed=1 -v backplane_seed_media=1 -f supabase/seed.sql against the matching development database.",
  );
}
seedMedia().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
