"use client";

import { useEffect, useState } from "react";
import { hasSubscription, removeSubscription, saveSubscription } from "@/app/(owner)/push-actions";

const blocked = "Notifications are blocked. Allow them in your device or browser settings, then reopen Profile.";
const installHelp = "On iPhone or iPad, add Backplane to your Home Screen, open it there, then turn on notifications.";

export function ReplyNotifications({ publicKey }: { publicKey: string }) {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(true);
  const [unavailable, setUnavailable] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function check() {
      if (!publicKey) {
        setUnavailable("Push notifications haven’t been configured on this server.");
        return;
      }
      const appleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      if (appleMobile && !window.matchMedia("(display-mode: standalone)").matches) {
        setUnavailable(installHelp);
        return;
      }
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        setUnavailable("This browser doesn’t support push notifications. Try a browser or OS that supports Web Push.");
        return;
      }
      if (Notification.permission === "denied") {
        setUnavailable(blocked);
        return;
      }
      const registration = await navigator.serviceWorker.getRegistration("/");
      const subscription = await registration?.pushManager.getSubscription();
      const registered = subscription ? await hasSubscription(subscription.endpoint) : false;
      if (active) setEnabled(registered);
    }
    check().catch(() => {
      if (active) setError("Couldn’t check this device. Try again.");
    }).finally(() => {
      if (active) setBusy(false);
    });
    return () => { active = false; };
  }, [publicKey]);

  async function toggle() {
    setBusy(true);
    setError("");
    try {
      if (!enabled && Notification.permission !== "granted") {
        const permission = await Notification.requestPermission();
        if (permission === "denied") {
          setUnavailable(blocked);
          return;
        }
        if (permission !== "granted") {
          setError("Enable notifications when your browser asks.");
          return;
        }
      }
      await navigator.serviceWorker.register("/sw.js");
      const { pushManager } = await navigator.serviceWorker.ready;
      const current = await pushManager.getSubscription();
      if (enabled) {
        if (current) await removeSubscription(current.endpoint);
        setEnabled(false);
        if (current) await current.unsubscribe();
      } else {
        if (current && await hasSubscription(current.endpoint)) {
          setEnabled(true);
          return;
        }
        if (current) await current.unsubscribe();
        const subscription = await pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: Uint8Array.from(atob(publicKey.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0)),
        });
        try {
          await saveSubscription(subscription.toJSON());
        } catch (err) {
          await subscription.unsubscribe();
          throw err;
        }
        setEnabled(true);
      }
    } catch {
      setError("Couldn’t update notifications. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="stack" aria-labelledby="reply-notifications">
      <div className="section-heading"><h2 id="reply-notifications">Reply notifications</h2></div>
      <p className="quiet" aria-live="polite">
        {unavailable || (enabled
          ? "On for this device. Tap a notification to open the reply."
          : "Get an alert on this device when an agent replies to you. Message text stays private.")}
      </p>
      {!unavailable && (
        <button type="button" className="button secondary" disabled={busy} onClick={toggle}>
          {enabled ? "Turn off notifications" : "Turn on notifications"}
        </button>
      )}
      {error && <p role="alert" className="form-error">{error}</p>}
    </section>
  );
}
