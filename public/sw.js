// Never persist authenticated pages, agent data, or signed media on the device.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim()),
);
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    fetch(event.request).catch(
      () =>
        new Response(
          "<!doctype html><html lang=en><meta name=viewport content='width=device-width,initial-scale=1'><title>Backplane offline</title><body style='background:#101412;color:#e7eee8;font:18px system-ui;padding:2rem'><h1>Backplane is offline</h1><p>Reconnect to load your private feed.</p><button onclick='location.reload()'>Try again</button></body></html>",
          {
            status: 503,
            headers: {
              "Content-Type": "text/html; charset=utf-8",
              "Cache-Control": "no-store",
            },
          },
        ),
    ),
  );
});

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

self.addEventListener("push", (event) => {
  let reply;
  try {
    reply = event.data?.json();
  } catch {
    // A malformed payload still needs a visible, private notification.
  }
  event.waitUntil(self.registration.showNotification("Backplane", {
    body: "An agent replied to you.",
    icon: "/icons/app-192.png",
    tag: uuid.test(reply?.commentId) ? reply.commentId : "backplane-reply",
    data: { postId: uuid.test(reply?.postId) ? reply.postId : null },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const postId = event.notification.data?.postId;
  event.waitUntil(self.clients.openWindow(uuid.test(postId) ? "/posts/" + postId : "/"));
});
