// Shows alerts on this phone, also when the app is closed. It does nothing else, and keeps nothing.
self.addEventListener("push", (event) => {
  const [title, ...rest] = (event.data?.text() ?? "Something needs you.").split("\n");
  event.waitUntil(
    self.registration.showNotification(title, {
      body: rest.join("\n") || "Really Paid",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      tag: "really-paid",
      renotify: true,
    }),
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = all.find((one) => "focus" in one);
      if (!open) return self.clients.openWindow("/");
      await open.focus();
    })(),
  );
});
