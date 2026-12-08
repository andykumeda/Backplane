// Run inside the app's network with its environment. Remove the check object on exit.
const base = process.env.SUPABASE_STORAGE_URL;
const bucket = process.env.BACKPLANE_MEDIA_BUCKET || "backplane-media";
const url =
  base + "/object/" + bucket + "/deployment-check-" + crypto.randomUUID();
const headers = {
  apikey: process.env.SUPABASE_API_KEY,
  Authorization: "Bearer " + process.env.SUPABASE_STORAGE_TOKEN,
};
const content = "Backplane storage deployment verification";
async function check(response) {
  if (response.ok) return response;
  const detail = await response.json().catch(() => ({}));
  throw new Error(
    "Storage check failed (" +
      response.status +
      "): " +
      (detail.message || detail.error || "Unknown response"),
  );
}
await check(
  await fetch(url, {
    method: "POST",
    headers: { ...headers, "Content-Type": "text/plain" },
    body: content,
  }),
);
try {
  const response = await check(await fetch(url, { headers }));
  if ((await response.text()) !== content)
    throw new Error("Storage readback differed");
} finally {
  await check(await fetch(url, { method: "DELETE", headers }));
}
console.log("Private Storage upload, readback and deletion passed.");
