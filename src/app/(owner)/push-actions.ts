"use server";

import { z } from "zod";
import { withActor } from "@/lib/data";
import { required } from "@/lib/auth";
import { parseSubscription } from "@/lib/push-subscription";
import { requireOwner } from "./model";

export async function saveSubscription(input: PushSubscriptionJSON) {
  const owner = await requireOwner();
  const { endpoint, keys } = parseSubscription(input, required("WEB_PUSH_HOSTS"));
  await withActor(owner, (db) => db.query(
    `INSERT INTO push_subscriptions(endpoint, p256dh, auth) VALUES($1,$2,$3)
     ON CONFLICT (endpoint) DO UPDATE SET p256dh=EXCLUDED.p256dh, auth=EXCLUDED.auth`,
    [endpoint, keys.p256dh, keys.auth],
  ));
}

export async function removeSubscription(input: string) {
  const owner = await requireOwner();
  const endpoint = z.string().min(1).max(4096).parse(input);
  await withActor(owner, db => db.query("DELETE FROM push_subscriptions WHERE endpoint=$1", [endpoint]));
}

export async function hasSubscription(input: string) {
  const owner = await requireOwner();
  const endpoint = z.string().min(1).max(4096).parse(input);
  return withActor(owner, async db => {
    const found = await db.query("SELECT 1 FROM push_subscriptions WHERE endpoint=$1", [endpoint]);
    return found.rowCount === 1;
  });
}
