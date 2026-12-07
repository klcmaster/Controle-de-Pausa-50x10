self.addEventListener("install", (event) => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

async function notifyClientsDiag(messageText) {
  const clientList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const client of clientList) {
    client.postMessage({
      type: "DIAG_LOG",
      text: messageText
    });
  }
}

async function closeNotificationsByPrefix(prefix = "pausa5010-") {
  const list = await self.registration.getNotifications();
  let closedCount = 0;
  for (const notif of list) {
    if (!prefix || (notif.tag && notif.tag.startsWith(prefix))) {
      notif.close();
      closedCount++;
    }
  }
  return closedCount;
}

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || !data.type) return;

  if (data.type === "CLOSE_NOTIFICATIONS") {
    event.waitUntil(
      (async () => {
        const count = await closeNotificationsByPrefix(data.prefix || "pausa5010-");
        if (count > 0) {
          await notifyClientsDiag(`SW fechou ${count} notificação(ões) (${data.reason || "limpeza"})`);
        }
      })()
    );
    return;
  }

  if (data.type !== "SHOW_NOTIFICATION") return;

  const options = {
    body: data.body || "",
    tag: data.tag || "pausas-5010",
    renotify: Boolean(data.renotify),
    requireInteraction: Boolean(data.requireInteraction),
    vibrate: data.vibrate || [200, 100, 200],
    data: {
      url: data.url || "./index.html"
    }
  };

  event.waitUntil(
    (async () => {
      // Se for alerta principal, fecha eventuais notificações anteriores para não acumular
      if (options.tag.endsWith("-main")) {
        await closeNotificationsByPrefix("pausa5010-");
      }
      await notifyClientsDiag(`SW recebeu [${options.tag}]: chamando showNotification`);
      try {
        await self.registration.showNotification(data.title || "Pausas 50/10", options);
        await notifyClientsDiag(`SW showNotification OK [${options.tag}]`);
      } catch (err) {
        await notifyClientsDiag(`SW showNotification ERRO [${options.tag}]: ${err && err.message ? err.message : err}`);
      }
    })()
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || "./index.html";

  event.waitUntil(
    (async () => {
      await closeNotificationsByPrefix("pausa5010-");
      const clientList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of clientList) {
        if ("focus" in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })()
  );
});