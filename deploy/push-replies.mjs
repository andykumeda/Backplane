import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { sendNotification, setVapidDetails } from "web-push";
import { validEndpoint } from "./push-endpoint.mjs";

function settings(env) {
  const required = (key) => {
    if (!env[key]) throw Error("Missing " + key);
    return env[key];
  };
  const positive = (key, fallback) => {
    const value = Number(env[key] ?? fallback);
    if (!Number.isSafeInteger(value) || value < 1) throw Error("Invalid " + key);
    return value;
  };
  return {
    database: required("DATABASE_URL"),
    hosts: required("WEB_PUSH_HOSTS"),
    vapidDetails: {
      subject: required("WEB_PUSH_SUBJECT"),
      publicKey: required("WEB_PUSH_PUBLIC_KEY"),
      privateKey: required("WEB_PUSH_PRIVATE_KEY"),
    },
    ttlSeconds: positive("WEB_PUSH_TTL_SECONDS", 86400),
    retrySeconds: positive("WEB_PUSH_RETRY_SECONDS", 60),
    timeoutMs: positive("WEB_PUSH_TIMEOUT_MS", 10000),
    pollMs: positive("WEB_PUSH_POLL_MS", 3000),
  };
}

export async function dispatchOne(db, config, send = sendNotification) {
  await db.query("BEGIN");
  try {
    const { rows: [job] } = await db.query(
      `SELECT d.comment_id,d.post_id,s.endpoint,s.p256dh,s.auth,
         $1::int - floor(extract(epoch from now()-d.created_at))::int AS ttl
       FROM backplane.push_deliveries d JOIN backplane.push_subscriptions s USING(endpoint)
       WHERE d.available_at<=now() ORDER BY d.available_at LIMIT 1 FOR UPDATE OF d SKIP LOCKED`,
      [config.ttlSeconds],
    );
    if (job) {
      const id = [job.comment_id, job.endpoint];
      let retry = false;
      let delay = config.retrySeconds;
      if (!validEndpoint(job.endpoint, config.hosts)) {
        console.error("Push delivery skipped: provider is outside WEB_PUSH_HOSTS");
      } else if (job.ttl > 0) {
        try {
          await send(
            { endpoint: job.endpoint, keys: { p256dh: job.p256dh, auth: job.auth } },
            JSON.stringify({ postId: job.post_id, commentId: job.comment_id }),
            {
              vapidDetails: config.vapidDetails,
              timeout: config.timeoutMs,
              TTL: job.ttl,
              topic: job.comment_id.replaceAll("-", ""),
            },
          );
        } catch (error) {
          if (error.statusCode === 410 || error.statusCode === 404) {
            // A browser may have renewed its keys at this endpoint while we were sending.
            await db.query("DELETE FROM backplane.push_subscriptions WHERE endpoint=$1 AND p256dh=$2 AND auth=$3",
              [job.endpoint, job.p256dh, job.auth]);
          } else {
            retry = true;
            const header = error.headers?.["retry-after"];
            const seconds = Number(header);
            const wait = Number.isFinite(seconds) ? seconds : (Date.parse(header) - Date.now()) / 1000;
            if (Number.isFinite(wait)) delay = Math.max(delay, Math.ceil(wait));
            console.error("Push delivery deferred", error.statusCode ?? "network error");
          }
        }
      }
      if (retry) {
        await db.query(
          `UPDATE backplane.push_deliveries SET available_at=now()+$3*interval '1 second'
           WHERE comment_id=$1 AND endpoint=$2`,
          [...id, Math.min(job.ttl, delay)],
        );
      } else {
        await db.query("DELETE FROM backplane.push_deliveries WHERE comment_id=$1 AND endpoint=$2", id);
      }
    }
    await db.query("COMMIT");
    return Boolean(job);
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = settings(process.env);
  setVapidDetails(config.vapidDetails.subject, config.vapidDetails.publicKey, config.vapidDetails.privateKey);
  const pool = new pg.Pool({ connectionString: config.database, max: 1 });
  pool.on("error", () => console.error("Push queue connection interrupted"));
  for (;;) {
    let worked = false;
    try {
      const db = await pool.connect();
      try {
        worked = await dispatchOne(db, config);
      } finally {
        db.release();
      }
    } catch {
      console.error("Push queue unavailable");
    }
    if (!worked) await sleep(config.pollMs);
  }
}
